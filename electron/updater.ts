import { app } from 'electron'
import electronUpdater from 'electron-updater'
import type { UpdateState } from '@shared/types'

/**
 * Auto-Update über GitHub Releases (electron-updater).
 * Aktiv nur in gepackten Builds – im Dev-Modus meldet der Status "disabled".
 * Ablauf: Start → Prüfung → automatischer Download → Banner in der UI →
 * Klick "Update installieren & neu starten" → quitAndInstall().
 */

const { autoUpdater } = electronUpdater

type Listener = (state: UpdateState) => void

let state: UpdateState = { status: app.isPackaged ? 'idle' : 'disabled' }
let listener: Listener | null = null
let started = false

/** Wandelt technische Fehler von electron-updater in eine kurze, verständliche Meldung um. */
export function friendlyUpdateError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err ?? '')
  if (/latest\.yml/i.test(msg) && /404/.test(msg)) {
    return 'Ein neues Update wird gerade veröffentlicht. Bitte in ein paar Minuten erneut suchen.'
  }
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ERR_INTERNET_DISCONNECTED|net::ERR_/i.test(msg)) {
    return 'Keine Verbindung zu GitHub. Bitte Internetverbindung prüfen.'
  }
  if (/\b(403|429)\b/.test(msg)) return 'GitHub hat die Anfrage vorübergehend begrenzt. Bitte später erneut versuchen.'
  if (/sha512|checksum/i.test(msg)) return 'Der Download war beschädigt. Bitte erneut nach Updates suchen.'
  // Sonst nur die erste, gekürzte Zeile zeigen – der volle Text landet im Log
  const first = msg.split(/\r?\n/)[0].trim()
  return first.length > 160 ? `${first.slice(0, 160)}…` : first || 'Unbekannter Fehler beim Update.'
}

function setState(next: UpdateState): void {
  state = next
  listener?.(state)
}

export function getUpdateState(): UpdateState {
  return state
}

export function onUpdateState(cb: Listener): void {
  listener = cb
}

export function initUpdater(): void {
  if (!app.isPackaged || started) return
  started = true

  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.allowPrerelease = false

  autoUpdater.on('checking-for-update', () => setState({ status: 'checking' }))
  autoUpdater.on('update-available', (info) => setState({ status: 'available', version: info.version }))
  autoUpdater.on('update-not-available', () => setState({ status: 'not-available' }))
  autoUpdater.on('download-progress', (p) =>
    setState({ status: 'downloading', version: state.version, percent: Math.round(p.percent) })
  )
  autoUpdater.on('update-downloaded', (info) => setState({ status: 'downloaded', version: info.version }))
  autoUpdater.on('error', (err) => {
    console.error('[updater]', err)
    setState({ status: 'error', error: friendlyUpdateError(err) })
  })

  void checkForUpdates()
  // alle 4 Stunden erneut prüfen
  setInterval(() => void checkForUpdates(), 4 * 60 * 60 * 1000).unref()
}

export async function checkForUpdates(): Promise<UpdateState> {
  if (!app.isPackaged) return state
  try {
    await autoUpdater.checkForUpdates()
  } catch (err) {
    console.error('[updater]', err)
    setState({ status: 'error', error: friendlyUpdateError(err) })
  }
  return state
}

export function installUpdate(): void {
  if (state.status !== 'downloaded') return
  // isSilent=false, isForceRunAfter=true → Installer zeigt Fortschritt und startet die App neu
  setImmediate(() => autoUpdater.quitAndInstall(false, true))
}
