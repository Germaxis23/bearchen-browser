import { dialog, type BrowserWindow, type Session } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { ExtensionEntry } from '@shared/types'
import { JsonStore } from './store'

/**
 * Erweiterungs-Manager für entpackte Chrome-Erweiterungen (Ordner mit manifest.json).
 * Die Liste liegt in userData/extensions.json; aktive Erweiterungen werden bei jedem
 * Start in alle Browsing-Sessions geladen.
 *
 * Hinweis: Electron unterstützt nur einen Teil der chrome.*-APIs. Reine Content-Script-
 * und viele MV3-Erweiterungen laufen, komplexe Browser-Action-UIs ggf. nur eingeschränkt.
 */

interface StoredExtension {
  path: string
  enabled: boolean
}

interface ManifestInfo {
  name: string
  version: string
}

class ExtensionManager {
  private store: JsonStore<StoredExtension[]> | null = null
  private sessions = new Set<Session>()
  /** path -> geladene Extension-ID je Session */
  private loaded = new Map<string, Map<Session, string>>()
  private errors = new Map<string, string>()

  private get db(): JsonStore<StoredExtension[]> {
    return (this.store ??= new JsonStore<StoredExtension[]>('extensions', []))
  }

  private readManifest(dir: string): ManifestInfo {
    const file = join(dir, 'manifest.json')
    const manifest = JSON.parse(readFileSync(file, 'utf8')) as {
      name?: string
      version?: string
      default_locale?: string
    }
    let name = manifest.name ?? 'Unbenannte Erweiterung'
    // __MSG_appName__ aus _locales auflösen
    const msg = /^__MSG_(.+)__$/.exec(name)
    if (msg) {
      for (const locale of ['de', manifest.default_locale ?? 'en', 'en']) {
        const messagesFile = join(dir, '_locales', locale, 'messages.json')
        if (!existsSync(messagesFile)) continue
        try {
          const messages = JSON.parse(readFileSync(messagesFile, 'utf8')) as Record<string, { message?: string }>
          const key = Object.keys(messages).find((k) => k.toLowerCase() === msg[1].toLowerCase())
          if (key && messages[key].message) {
            name = messages[key].message!
            break
          }
        } catch {
          /* ignore */
        }
      }
    }
    return { name, version: manifest.version ?? '?' }
  }

  list(): ExtensionEntry[] {
    return this.db.get().map((e) => {
      let info: ManifestInfo = { name: e.path, version: '?' }
      let error = this.errors.get(e.path)
      try {
        info = this.readManifest(e.path)
      } catch {
        error = 'manifest.json nicht gefunden oder ungültig'
      }
      const ids = this.loaded.get(e.path)
      return {
        path: e.path,
        enabled: e.enabled,
        name: info.name,
        version: info.version,
        id: ids ? [...ids.values()][0] : undefined,
        error
      }
    })
  }

  private async loadInto(ses: Session, path: string): Promise<void> {
    try {
      const ext = await ses.extensions.loadExtension(path, { allowFileAccess: true })
      const map = this.loaded.get(path) ?? new Map<Session, string>()
      map.set(ses, ext.id)
      this.loaded.set(path, map)
      this.errors.delete(path)
    } catch (err) {
      this.errors.set(path, (err as Error).message)
      console.warn(`[extensions] ${path} konnte nicht geladen werden:`, err)
    }
  }

  private unload(path: string): void {
    const map = this.loaded.get(path)
    if (!map) return
    for (const [ses, id] of map) {
      try {
        ses.extensions.removeExtension(id)
      } catch {
        /* ignore */
      }
    }
    this.loaded.delete(path)
  }

  /** Registriert eine Session und lädt alle aktiven Erweiterungen hinein. */
  async attach(ses: Session): Promise<void> {
    if (this.sessions.has(ses)) return
    this.sessions.add(ses)
    for (const e of this.db.get()) if (e.enabled) await this.loadInto(ses, e.path)
  }

  async add(win: BrowserWindow | null): Promise<ExtensionEntry[]> {
    const opts: Electron.OpenDialogOptions = {
      title: 'Entpackte Erweiterung auswählen (Ordner mit manifest.json)',
      properties: ['openDirectory']
    }
    const result = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (result.canceled || !result.filePaths[0]) return this.list()
    const path = resolve(result.filePaths[0])
    if (!existsSync(join(path, 'manifest.json'))) {
      await dialog.showMessageBox({
        type: 'error',
        message: 'Keine Erweiterung gefunden',
        detail: 'Der gewählte Ordner enthält keine manifest.json.'
      })
      return this.list()
    }
    const all = this.db.get()
    if (!all.some((e) => e.path === path)) {
      this.db.set([...all, { path, enabled: true }])
      for (const ses of this.sessions) await this.loadInto(ses, path)
    }
    return this.list()
  }

  async setEnabled(path: string, enabled: boolean): Promise<ExtensionEntry[]> {
    this.db.set(this.db.get().map((e) => (e.path === path ? { ...e, enabled } : e)))
    if (enabled) for (const ses of this.sessions) await this.loadInto(ses, path)
    else this.unload(path)
    return this.list()
  }

  remove(path: string): ExtensionEntry[] {
    this.unload(path)
    this.errors.delete(path)
    this.db.set(this.db.get().filter((e) => e.path !== path))
    return this.list()
  }
}

export const extensionManager = new ExtensionManager()
