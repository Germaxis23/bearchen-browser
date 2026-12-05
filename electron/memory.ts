import { webContents, type BrowserWindow, type WebContents } from 'electron'
import { freemem } from 'node:os'
import { IPC, type MemoryPressure } from '@shared/types'

/**
 * Speicher-Wächter:
 * - beobachtet den freien Arbeitsspeicher von Windows; wird er knapp, bittet er die
 *   Fenster, Hintergrund-Tabs schlafen zu legen (statt dass alles einfriert)
 * - meldet abgestürzte oder hängende Seiten, damit die Oberfläche „Neu laden“ anbieten kann
 */

const CHECK_MS = 15_000
const MODERATE = 1024 ** 3 // < 1 GB frei
const CRITICAL = 512 * 1024 ** 2 // < 512 MB frei

export function pressureLevel(free = freemem()): MemoryPressure {
  if (free < CRITICAL) return 'critical'
  if (free < MODERATE) return 'moderate'
  return 'normal'
}

interface Deps {
  handle: <T extends unknown[], R>(channel: string, fn: (win: BrowserWindow, ...args: T) => R | Promise<R>) => void
  broadcast: (channel: string, ...args: unknown[]) => void
  sendToHost: (contents: WebContents, channel: string, ...args: unknown[]) => void
}

let deps: Deps | null = null

export function initMemoryGuard(d: Deps): void {
  deps = d
  let last: MemoryPressure = 'normal'
  let lastSent = 0
  setInterval(() => {
    const level = pressureLevel()
    // bei Wechsel sofort, unter Druck jede Minute erneut melden
    if (level !== last || (level !== 'normal' && Date.now() - lastSent > 60_000)) {
      d.broadcast(IPC.memoryPressure, level)
      lastSent = Date.now()
    }
    last = level
  }, CHECK_MS).unref()

  d.handle(IPC.tabsRecover, (_w, id: number) => {
    const wc = webContents.fromId(Number(id))
    if (!wc || wc.isDestroyed()) return
    if (!wc.isCrashed()) wc.forcefullyCrashRenderer() // hängt → Prozess beenden, dann neu laden
    wc.reload()
  })
}

/** Für jede Webseite: Absturz/Hänger an die Oberfläche melden. */
export function watchPage(contents: WebContents): void {
  const report = (kind: 'crashed' | 'oom' | 'hung' | null): void => deps?.sendToHost(contents, IPC.tabsProblem, { webContentsId: contents.id, kind })
  contents.on('render-process-gone', (_e, details) => {
    if (details.reason === 'clean-exit') return
    report(details.reason === 'oom' ? 'oom' : 'crashed')
  })
  contents.on('unresponsive', () => report('hung'))
  contents.on('responsive', () => report(null))
  contents.on('did-start-loading', () => report(null))
}
