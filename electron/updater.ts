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
  autoUpdater.on('error', (err) => setState({ status: 'error', error: err?.message ?? String(err) }))

  void checkForUpdates()
  // alle 4 Stunden erneut prüfen
  setInterval(() => void checkForUpdates(), 4 * 60 * 60 * 1000).unref()
}

export async function checkForUpdates(): Promise<UpdateState> {
  if (!app.isPackaged) return state
  try {
    await autoUpdater.checkForUpdates()
  } catch (err) {
    setState({ status: 'error', error: (err as Error).message })
  }
  return state
}

export function installUpdate(): void {
  if (state.status !== 'downloaded') return
  // isSilent=false, isForceRunAfter=true → Installer zeigt Fortschritt und startet die App neu
  setImmediate(() => autoUpdater.quitAndInstall(false, true))
}
