import { app, BrowserWindow, dialog, ipcMain, MessageChannelMain, nativeImage, session, type IpcMainEvent } from 'electron'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { IPC, WEB_IPC, type CameraBackgroundImage } from '@shared/types'
import { settingsStore } from './settings'

/**
 * KI-Bildhelfer für die Kamera-Verbesserung.
 *
 * Ein unsichtbares Fenster führt die KI-Modelle aus (MediaPipe: Personen-/Haut-/Haar-Erkennung
 * und Gesichtserkennung, lokal auf der Grafikkarte). Webseiten dürfen selbst oft kein WebAssembly
 * laden (Content-Security-Policy) – deshalb bekommt jede Seite, deren Kamera verbessert wird,
 * einen eigenen MessagePort zu diesem Helfer. Über den Port schickt die Seite ein kleines
 * Vorschaubild (256×144) und erhält Masken + Gesichter zurück; das große Bild verlässt die Seite nie.
 *
 * - Startet erst, wenn eine Kamera mit eingeschalteter Verbesserung läuft; beendet sich 90 s
 *   nach dem letzten Nutzer wieder.
 * - Alle Modelle und Laufzeitdateien liegen im Programmordner – nichts aus dem Internet.
 * - Eigene Hintergrundbilder liegen in userData/camera-backgrounds.
 */

type Handle = <T extends unknown[], R>(channel: string, fn: (win: BrowserWindow, ...args: T) => R | Promise<R>) => void

const H = {
  asset: 'vision:asset',
  background: 'vision:background',
  clients: 'vision:clients',
  client: 'vision:client'
}

/** Dateien des Helfers: [beim Entwickeln, im Installer unter resources/vision] */
const ASSETS: Record<string, [string, string]> = {
  'wasm-js': ['node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.js', 'wasm/vision_wasm_internal.js'],
  'wasm-bin': ['node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm', 'wasm/vision_wasm_internal.wasm'],
  segmenter: ['assets/models/selfie_multiclass_256x256.tflite', 'models/selfie_multiclass_256x256.tflite'],
  face: ['assets/models/blaze_face_short_range.tflite', 'models/blaze_face_short_range.tflite'],
  fsrcnn: ['assets/models/fsrcnn_small_x2.json', 'models/fsrcnn_small_x2.json']
}

const assetPath = (name: string): string | null => {
  const a = ASSETS[name]
  if (!a) return null
  return app.isPackaged ? join(process.resourcesPath, 'vision', a[1]) : join(app.getAppPath(), a[0])
}

let host: BrowserWindow | null = null
let ready: Promise<void> | null = null
let idleTimer: NodeJS.Timeout | null = null
const portsPerSender = new Map<number, number>()

const bgDir = (): string => join(app.getPath('userData'), 'camera-backgrounds')

function ensureHost(): Promise<void> {
  if (host && !host.isDestroyed() && ready) return ready
  const partition = 'baerchen-vision'
  const ses = session.fromPartition(partition)
  // der Helfer darf nichts aus dem Netz laden und nichts anfragen
  ses.setPermissionRequestHandler((_wc, _p, cb) => cb(false))
  ses.setPermissionCheckHandler(() => false)
  ses.webRequest.onBeforeRequest((d, cb) => {
    const u = d.url
    const local = u.startsWith('file:') || u.startsWith('blob:') || u.startsWith('data:') || u.startsWith('devtools:')
    const dev = !app.isPackaged && /^(http|ws):\/\/(localhost|127\.0\.0\.1):\d+\//.test(u)
    cb({ cancel: !(local || dev) })
  })
  const win = new BrowserWindow({
    show: false,
    width: 320,
    height: 240,
    skipTaskbar: true,
    focusable: false,
    title: 'Bärchen KI-Bildhelfer',
    webPreferences: {
      preload: join(__dirname, '../preload/vision.js'),
      partition,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      spellcheck: false
    }
  })
  host = win
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.on('render-process-gone', () => {
    // abgestürzt → beim nächsten Bedarf neu starten; Seiten bemerken das am geschlossenen Port
    if (host === win) {
      host = null
      ready = null
    }
    if (!win.isDestroyed()) win.destroy()
  })
  win.on('closed', () => {
    if (host === win) {
      host = null
      ready = null
    }
  })
  ready = new Promise<void>((resolve) => win.webContents.once('did-finish-load', () => resolve()))
  if (!app.isPackaged && process.env['ELECTRON_RENDERER_URL']) void win.loadURL(new URL('vision.html', process.env['ELECTRON_RENDERER_URL']).toString())
  else void win.loadFile(join(__dirname, '../renderer/vision.html'))
  return ready
}

/** Wird beim Schließen des letzten Browserfensters aufgerufen. */
export function stopVision(): void {
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = null
  if (host && !host.isDestroyed()) host.destroy()
  host = null
  ready = null
}

const fromHost = (e: { sender: Electron.WebContents }): boolean => !!host && !host.isDestroyed() && e.sender === host.webContents

/** Hintergrundbild verkleinern (max. 1920 px breit) und als JPEG ablegen. */
function storeBackground(path: string): CameraBackgroundImage | null {
  let img = nativeImage.createFromPath(path)
  if (img.isEmpty()) return null
  const { width } = img.getSize()
  if (width > 1920) img = img.resize({ width: 1920, quality: 'best' })
  const jpg = img.toJPEG(88)
  const id = createHash('sha256').update(jpg).digest('hex').slice(0, 16)
  mkdirSync(bgDir(), { recursive: true })
  writeFileSync(join(bgDir(), `${id}.jpg`), jpg)
  return { id, thumb: img.resize({ width: 160, quality: 'good' }).toDataURL() }
}

const thumbs = new Map<string, string>()
function listBackgrounds(): CameraBackgroundImage[] {
  if (!existsSync(bgDir())) return []
  return readdirSync(bgDir())
    .filter((f) => /^[a-f0-9]{16}\.jpg$/.test(f))
    .map((f) => {
      const id = f.slice(0, 16)
      let thumb = thumbs.get(id)
      if (!thumb) {
        thumb = nativeImage.createFromPath(join(bgDir(), f)).resize({ width: 160, quality: 'good' }).toDataURL()
        thumbs.set(id, thumb)
      }
      return { id, thumb }
    })
}

export function initVision(handle: Handle): void {
  // Seite (Webview, iframe oder Oberfläche) möchte KI-Masken für ihre Kamera
  ipcMain.on(WEB_IPC.visionWant, (e: IpcMainEvent) => {
    const cam = settingsStore.get().mediaFx.camera
    if (!cam?.enabled) return
    const id = e.sender.id
    const open = portsPerSender.get(id) ?? 0
    if (open >= 6) return // eine Seite braucht nie so viele – Schutz vor Missbrauch
    portsPerSender.set(id, open + 1)
    e.sender.once('destroyed', () => portsPerSender.delete(id))
    const frame = e.senderFrame
    void ensureHost().then(() => {
      if (!host || host.isDestroyed() || !frame || frame.isDestroyed()) return
      const { port1, port2 } = new MessageChannelMain()
      host.webContents.postMessage(H.client, null, [port1])
      frame.postMessage(WEB_IPC.visionPort, null, [port2])
    })
  })

  ipcMain.handle(H.asset, async (e, name: string) => {
    if (!fromHost(e)) throw new Error('Nicht erlaubt')
    const p = assetPath(String(name))
    if (!p) throw new Error('Unbekannte Datei')
    return new Uint8Array(await readFile(p))
  })

  ipcMain.handle(H.background, async (e, id: string) => {
    if (!fromHost(e) || !/^[a-f0-9]{16}$/.test(String(id))) return null
    const p = join(bgDir(), `${id}.jpg`)
    return existsSync(p) ? new Uint8Array(await readFile(p)) : null
  })

  // der Helfer meldet, wie viele Seiten ihn gerade nutzen → nach 90 s ohne Nutzer beenden
  ipcMain.on(H.clients, (e, n: number) => {
    if (!fromHost(e)) return
    if (idleTimer) clearTimeout(idleTimer)
    idleTimer = null
    portsPerSender.clear()
    if (Number(n) <= 0) idleTimer = setTimeout(stopVision, 90_000)
  })

  handle(IPC.camBgList, () => listBackgrounds())
  handle(IPC.camBgAdd, async (win) => {
    const res = await dialog.showOpenDialog(win, {
      title: 'Hintergrundbild wählen',
      properties: ['openFile'],
      filters: [{ name: 'Bilder', extensions: ['jpg', 'jpeg', 'png', 'webp', 'bmp'] }]
    })
    if (res.canceled || !res.filePaths[0]) return null
    try {
      return storeBackground(res.filePaths[0])
    } catch {
      return null
    }
  })
  handle(IPC.camBgRemove, (_w, id: string) => {
    if (/^[a-f0-9]{16}$/.test(String(id))) rmSync(join(bgDir(), `${id}.jpg`), { force: true })
    thumbs.delete(String(id))
    return listBackgrounds()
  })
}
