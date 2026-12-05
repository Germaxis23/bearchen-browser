import { app, ipcMain, safeStorage, webContents, type BrowserWindow, type WebContents, type WebFrameMain } from 'electron'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { IPC, WEB_IPC, type PagePrompt, type PasswordList } from '@shared/types'
import { settingsStore } from './settings'
import { sendToFrame, webFrameInfo } from './webFrames'

/**
 * Passwort-Tresor.
 * - Benutzernamen, E-Mails, Passwörter und die „Nie speichern“-Liste liegen zusammen in
 *   userData/passwords.vault, komplett verschlüsselt über Electron safeStorage
 *   (Windows: DPAPI, an dein Windows-Konto gebunden). Nichts davon verlässt den Rechner.
 * - Gespeichert wird nur, wenn du in der Leiste „Speichern“ klickst.
 * - Die Browser-Oberfläche bekommt Passwörter nie mit, außer du klickst in den
 *   Einstellungen ausdrücklich auf „Anzeigen“.
 */

interface Entry {
  id: string
  site: string
  host: string
  username: string
  password: string
  created: number
  updated: number
}

interface Vault {
  entries: Entry[]
  never: string[]
}

interface Pending {
  site: string
  host: string
  username: string
  password: string
}

const LIMIT = 512

class PasswordVault {
  private cache: Vault | null = null

  private get file(): string {
    return join(app.getPath('userData'), 'passwords.vault')
  }

  available(): boolean {
    return safeStorage.isEncryptionAvailable()
  }

  load(): Vault {
    if (this.cache) return this.cache
    this.cache = { entries: [], never: [] }
    if (!existsSync(this.file)) return this.cache
    try {
      const parsed = JSON.parse(safeStorage.decryptString(readFileSync(this.file))) as Partial<Vault>
      this.cache = { entries: Array.isArray(parsed.entries) ? parsed.entries : [], never: Array.isArray(parsed.never) ? parsed.never : [] }
    } catch (err) {
      // nicht entschlüsselbar (z. B. anderes Windows-Konto): Datei aufheben statt überschreiben
      console.error('[passwords] Tresor nicht lesbar:', err)
      renameSync(this.file, `${this.file}.unlesbar-${Date.now()}`)
    }
    return this.cache
  }

  private save(): void {
    if (!this.cache || !this.available()) return
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, safeStorage.encryptString(JSON.stringify(this.cache)))
    renameSync(tmp, this.file)
  }

  forSite(site: string): Entry[] {
    return this.load().entries.filter((e) => e.site === site)
  }

  get(id: string): Entry | undefined {
    return this.load().entries.find((e) => e.id === id)
  }

  upsert(p: Pending): void {
    const v = this.load()
    const existing = v.entries.find((e) => e.site === p.site && e.username === p.username)
    const now = Date.now()
    if (existing) Object.assign(existing, { password: p.password, host: p.host, updated: now })
    else v.entries.push({ id: randomUUID(), ...p, created: now, updated: now })
    this.save()
  }

  remove(id: string): void {
    const v = this.load()
    v.entries = v.entries.filter((e) => e.id !== id)
    this.save()
  }

  addNever(site: string): void {
    const v = this.load()
    if (!v.never.includes(site)) v.never.push(site)
    this.save()
  }

  removeNever(site: string): void {
    const v = this.load()
    v.never = v.never.filter((s) => s !== site)
    this.save()
  }

  list(): PasswordList {
    const v = this.load()
    return {
      available: this.available(),
      entries: v.entries
        .map(({ id, site, host, username, updated }) => ({ id, site, host, username, updated }))
        .sort((a, b) => a.site.localeCompare(b.site) || a.username.localeCompare(b.username)),
      never: [...v.never].sort()
    }
  }
}

export const vault = new PasswordVault()

function str(v: unknown): string {
  return typeof v === 'string' ? v.slice(0, LIMIT) : ''
}

interface Deps {
  handle: <T extends unknown[], R>(channel: string, fn: (win: BrowserWindow, ...args: T) => R | Promise<R>) => void
  sendToHost: (contents: WebContents, channel: string, ...args: unknown[]) => void
}

export function initPasswords({ handle, sendToHost }: Deps): void {
  const pending = new Map<number, Pending>()
  const usernameHint = new Map<number, { site: string; username: string; t: number }>()
  const fillFrames = new Map<number, { frame: WebFrameMain; site: string }>()

  const clear = (id: number, kind: PagePrompt['kind']): void => {
    const wc = webContents.fromId(id)
    if (wc) sendToHost(wc, IPC.promptClear, { webContentsId: id, kind })
  }

  // ---------------------------------------------------------------- aus Webseiten
  ipcMain.on(WEB_IPC.pwUsername, (e, username: unknown) => {
    const info = webFrameInfo(e)
    const name = str(username).trim()
    if (info && name) usernameHint.set(e.sender.id, { site: info.site, username: name, t: Date.now() })
  })

  ipcMain.on(WEB_IPC.pwSubmit, (e, data: { username?: unknown; password?: unknown }) => {
    const info = webFrameInfo(e)
    const password = str(data?.password)
    if (!info || info.incognito || !password || !vault.available()) return
    if (!settingsStore.get().savePasswords || vault.load().never.includes(info.site)) return
    let username = str(data?.username).trim()
    const hint = usernameHint.get(e.sender.id)
    if (!username && hint && hint.site === info.site && Date.now() - hint.t < 10 * 60_000) username = hint.username
    const existing = vault.forSite(info.site).find((x) => x.username === username)
    if (existing?.password === password) return // schon so gespeichert
    pending.set(e.sender.id, { site: info.site, host: info.host, username, password })
    const prompt: PagePrompt = { kind: 'save', webContentsId: e.sender.id, site: info.site, username, update: !!existing }
    sendToHost(e.sender, IPC.promptShow, prompt)
    e.sender.once('destroyed', () => pending.delete(e.sender.id))
  })

  /** Seite hat ein Login-Formular: genau ein Login → direkt ausfüllen, mehrere → Auswahl zeigen. */
  ipcMain.handle(WEB_IPC.pwFillRequest, (e) => {
    const info = webFrameInfo(e)
    if (!info || !vault.available()) return null
    const entries = vault.forSite(info.site)
    if (!entries.length) return null
    fillFrames.set(e.sender.id, { frame: info.frame, site: info.site })
    if (entries.length === 1) return { username: entries[0].username, password: entries[0].password }
    const prompt: PagePrompt = {
      kind: 'choose',
      webContentsId: e.sender.id,
      site: info.site,
      accounts: entries.map((x) => ({ id: x.id, username: x.username || '(ohne Benutzername)' }))
    }
    sendToHost(e.sender, IPC.promptShow, prompt)
    return null
  })

  // ---------------------------------------------------------------- aus der Oberfläche
  handle(IPC.pwList, () => vault.list())
  handle(IPC.pwReveal, (_w, id: string) => vault.get(String(id))?.password ?? '')
  handle(IPC.pwRemove, (_w, id: string) => {
    vault.remove(String(id))
    return vault.list()
  })
  handle(IPC.pwRemoveNever, (_w, site: string) => {
    vault.removeNever(String(site))
    return vault.list()
  })
  handle(IPC.pwRespond, (_w, id: number, action: 'save' | 'never' | 'dismiss') => {
    const p = pending.get(id)
    pending.delete(id)
    clear(id, 'save')
    if (!p) return
    if (action === 'save') vault.upsert(p)
    else if (action === 'never') vault.addNever(p.site)
  })
  handle(IPC.pwFill, (_w, id: number, entryId: string) => {
    const target = fillFrames.get(id)
    const entry = vault.get(String(entryId))
    clear(id, 'choose')
    // nur in die Seite, zu der der Login gehört
    if (!target || !entry || entry.site !== target.site) return
    sendToFrame(target.frame, WEB_IPC.pwFill, { username: entry.username, password: entry.password })
  })
}
