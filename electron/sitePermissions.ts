import { webContents, type BrowserWindow, type WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
import { IPC, type PagePrompt, type SitePermission, type SitePermissionKind } from '@shared/types'
import { JsonStore } from './store'

/**
 * Kamera- und Mikrofon-Zugriff nur nach Nachfrage.
 * - Will eine Seite Kamera/Mikrofon, erscheint über ihr eine Karte „Erlauben / Blockieren“.
 * - Gemerkte Entscheidungen gelten pro Seite (Origin) und lassen sich unter
 *   Einstellungen → Sicherheit wieder entfernen. Im Inkognito-Modus wird nichts gemerkt.
 * - Navigiert die Seite weg oder wird der Tab geschlossen, gilt die Anfrage als abgelehnt.
 */

type Decision = 'allow' | 'block'
type Stored = Record<string, Partial<Record<SitePermissionKind, Decision>>>

const store = new JsonStore<Stored>('site-permissions', {})
/** Entscheidungen ohne „Merken“ und im Inkognito-Modus: gelten bis zum Neustart. */
const sessionOnly = new Map<string, Partial<Record<SitePermissionKind, Decision>>>()

interface Pending {
  wcId: number
  origin: string
  kinds: SitePermissionKind[]
  incognito: boolean
  callback: (granted: boolean) => void
  cleanup: () => void
}
const pending = new Map<string, Pending>()

let sendToHost: ((contents: WebContents, channel: string, ...args: unknown[]) => void) | null = null

function decisionFor(origin: string, kind: SitePermissionKind): Decision | undefined {
  return sessionOnly.get(origin)?.[kind] ?? store.get()[origin]?.[kind]
}

function finish(id: string, granted: boolean): void {
  const p = pending.get(id)
  if (!p) return
  pending.delete(id)
  p.cleanup()
  p.callback(granted)
  const wc = webContents.fromId(p.wcId)
  if (wc && !wc.isDestroyed()) sendToHost?.(wc, IPC.promptClear, { webContentsId: p.wcId, kind: 'permission' })
}

/** Aus dem Permission-Handler der Session aufgerufen, wenn eine Seite Kamera/Mikrofon will. */
export function requestMediaPermission(wc: WebContents, requestingUrl: string, mediaTypes: string[], incognito: boolean, callback: (granted: boolean) => void): void {
  let origin: string
  try {
    origin = new URL(requestingUrl || wc.getURL()).origin
  } catch {
    return callback(false)
  }
  const kinds: SitePermissionKind[] = []
  if (mediaTypes.includes('video')) kinds.push('camera')
  if (mediaTypes.includes('audio')) kinds.push('microphone')
  if (!kinds.length) return callback(true) // z. B. nur Geräteliste

  const decisions = kinds.map((k) => decisionFor(origin, k))
  if (decisions.some((d) => d === 'block')) return callback(false)
  if (decisions.every((d) => d === 'allow')) return callback(true)

  // ältere offene Anfrage desselben Tabs ablehnen – es gibt nur eine Karte pro Tab
  for (const [id, p] of pending) if (p.wcId === wc.id) finish(id, false)

  const id = randomUUID()
  const onNavigate = (e: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>): void => {
    if (e.isMainFrame && !e.isSameDocument) finish(id, false)
  }
  const onDestroyed = (): void => finish(id, false)
  wc.on('did-start-navigation', onNavigate)
  wc.once('destroyed', onDestroyed)
  const cleanup = (): void => {
    if (wc.isDestroyed()) return
    wc.off('did-start-navigation', onNavigate)
    wc.off('destroyed', onDestroyed)
  }
  pending.set(id, { wcId: wc.id, origin, kinds, incognito, callback, cleanup })

  const prompt: PagePrompt = {
    kind: 'permission',
    webContentsId: wc.id,
    requestId: id,
    site: new URL(origin).host,
    camera: kinds.includes('camera'),
    microphone: kinds.includes('microphone'),
    incognito
  }
  sendToHost?.(wc, IPC.promptShow, prompt)
}

function list(): SitePermission[] {
  return Object.entries(store.get())
    .flatMap(([origin, perms]) =>
      (Object.entries(perms) as [SitePermissionKind, Decision][]).map(([kind, decision]) => ({ origin, kind, decision }))
    )
    .sort((a, b) => a.origin.localeCompare(b.origin) || a.kind.localeCompare(b.kind))
}

type Handle = <T extends unknown[], R>(channel: string, fn: (win: BrowserWindow, ...args: T) => R | Promise<R>) => void

export function initSitePermissions(deps: { handle: Handle; sendToHost: NonNullable<typeof sendToHost> }): void {
  sendToHost = deps.sendToHost
  deps.handle(IPC.permRespond, (_w, id: string, allow: boolean, remember: boolean) => {
    const p = pending.get(String(id))
    if (!p) return
    const decision: Decision = allow ? 'allow' : 'block'
    const patch = Object.fromEntries(p.kinds.map((k) => [k, decision]))
    if (remember && !p.incognito) store.set({ ...store.get(), [p.origin]: { ...store.get()[p.origin], ...patch } })
    else sessionOnly.set(p.origin, { ...sessionOnly.get(p.origin), ...patch })
    finish(String(id), !!allow)
  })
  deps.handle(IPC.permList, () => list())
  deps.handle(IPC.permRemove, (_w, origin: string, kind: SitePermissionKind) => {
    const all = { ...store.get() }
    const entry = { ...all[String(origin)] }
    delete entry[kind]
    if (Object.keys(entry).length) all[String(origin)] = entry
    else delete all[String(origin)]
    store.set(all)
    sessionOnly.delete(String(origin))
    return list()
  })
}
