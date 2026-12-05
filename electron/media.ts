import { dialog, ipcMain, protocol, session, shell, webContents, type BrowserWindow } from 'electron'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { basename, extname } from 'node:path'
import { Readable } from 'node:stream'
import { randomBytes } from 'node:crypto'
import { IPC, WEB_IPC, type CameraBackground, type CameraFilter, type DevicePrefs, type MediaCommand, type MediaFx, type MediaStatus, type Settings } from '@shared/types'

import { settingsStore } from './settings'

const CAMERA_FILTERS: CameraFilter[] = ['none', 'warm', 'cool', 'vivid', 'bw', 'sepia', 'cinema', 'beauty']
const CAMERA_BG: CameraBackground[] = ['none', 'blur', 'color', 'image']

/**
 * Medien im Main-Process:
 * - gibt Webseiten beim Laden die Geräte- und Klang-Einstellungen (webmedia:init)
 * - verteilt Änderungen live an alle offenen Seiten und ihre iframes
 * - leitet Befehle der Oberfläche (Loop, Tempo, Bild-in-Bild …) an die Medien eines Tabs
 * - liefert lokale Dateien für den Player über baerchen-media://<token> (mit Spulen/Range)
 */

export const MEDIA_SCHEME = 'baerchen-media'

/** Dateiendungen, die der Player anbietet (abspielbar entscheidet am Ende Chromium). */
export const MEDIA_EXTENSIONS = ['mp4', 'm4v', 'webm', 'mkv', 'mov', 'ogv', 'mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'oga', 'opus', 'weba', 'avi', 'wmv', 'flv', 'wma', '3gp']

const MIME: Record<string, string> = {
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mkv: 'video/x-matroska', mov: 'video/quicktime', ogv: 'video/ogg', '3gp': 'video/3gpp',
  avi: 'video/x-msvideo', wmv: 'video/x-ms-wmv', flv: 'video/x-flv',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', flac: 'audio/flac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', weba: 'audio/webm', wma: 'audio/x-ms-wma'
}

/** Nur Dateien, die du selbst gewählt hast, sind über das Schema erreichbar. */
const files = new Map<string, string>()

export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: MEDIA_SCHEME, privileges: { stream: true, supportFetchAPI: true, standard: true, secure: true, corsEnabled: true } }])
}

function tokenFor(path: string): string {
  for (const [t, p] of files) if (p === path) return t
  const t = randomBytes(16).toString('hex')
  files.set(t, path)
  return t
}

function entry(path: string): { name: string; url: string; path: string } {
  return { name: basename(path), url: `${MEDIA_SCHEME}://${tokenFor(path)}/${encodeURIComponent(basename(path))}`, path }
}

/** Freigabe, damit EQ/Boost auch im Player wirken (nur die Oberfläche kann das Schema überhaupt laden). */
const CORS = { 'access-control-allow-origin': '*' }

function serve(): void {
  // nur die Browser-Oberfläche (Default-Session) darf lokale Dateien abspielen
  session.defaultSession.protocol.handle(MEDIA_SCHEME, (req) => {
    const token = new URL(req.url).host
    const path = files.get(token)
    if (!path || !existsSync(path)) return new Response('Nicht gefunden', { status: 404 })
    const size = statSync(path).size
    const type = MIME[extname(path).slice(1).toLowerCase()] ?? 'application/octet-stream'
    const range = /bytes=(\d*)-(\d*)/.exec(req.headers.get('range') ?? '')
    if (!range) {
      return new Response(Readable.toWeb(createReadStream(path)) as ReadableStream, {
        headers: { 'content-type': type, 'content-length': String(size), 'accept-ranges': 'bytes', ...CORS }
      })
    }
    let start = range[1] ? Number(range[1]) : size - Number(range[2])
    let end = range[1] && range[2] ? Number(range[2]) : size - 1
    start = Math.max(0, Math.min(start, size - 1))
    end = Math.max(start, Math.min(end, size - 1))
    return new Response(Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream, {
      status: 206,
      headers: { 'content-type': type, 'content-length': String(end - start + 1), 'content-range': `bytes ${start}-${end}/${size}`, 'accept-ranges': 'bytes', ...CORS }
    })
  })
}

const helperCall = (cmd: MediaCommand): string => `globalThis[Symbol.for('baerchen.media')]?.cmd(${JSON.stringify(cmd)}) ?? null`

function isStatus(v: unknown): v is MediaStatus {
  const s = v as MediaStatus
  return !!s && typeof s === 'object' && typeof s.count === 'number' && typeof s.rate === 'number'
}

/** Befehl an genau einen Frame (z. B. den rechtsgeklickten). */
export async function frameCommand(frame: Electron.WebFrameMain, cmd: MediaCommand): Promise<MediaStatus | null> {
  const res = await frame.executeJavaScript(helperCall(cmd), cmd.type === 'pip' || cmd.type === 'toggle').catch(() => null)
  return isStatus(res) ? res : null
}

/** Standbild des Videos in diesem Frame als PNG-Daten-URL. */
export async function frameSnapshot(frame: Electron.WebFrameMain): Promise<string | null> {
  const res = await frame.executeJavaScript(`globalThis[Symbol.for('baerchen.media')]?.snapshot() ?? null`).catch(() => null)
  return typeof res === 'string' && res.startsWith('data:image/png;base64,') && res.length < 60_000_000 ? res : null
}

/** Befehl an alle Frames eines Tabs; Antwort vom Frame mit dem spielenden/meisten Medien. */
async function sendCommand(wcId: number, cmd: MediaCommand): Promise<MediaStatus | null> {
  const wc = webContents.fromId(wcId)
  if (!wc || wc.isDestroyed() || wc.session === session.defaultSession) return null
  let frames: Electron.WebFrameMain[] = []
  try {
    frames = wc.mainFrame.framesInSubtree
  } catch {
    return null
  }
  // Statusabfrage zuerst, damit Loop/Tempo nur dort landen, wo wirklich etwas spielt
  const states = await Promise.all(frames.map((f) => f.executeJavaScript(helperCall({ type: 'status' })).catch(() => null)))
  const ranked = frames
    .map((f, i) => ({ f, s: isStatus(states[i]) ? states[i] : null }))
    .filter((x): x is { f: Electron.WebFrameMain; s: MediaStatus } => !!x.s && x.s.count > 0)
    .sort((a, b) => Number(b.s.playing) - Number(a.s.playing) || b.s.duration - a.s.duration)
  const target = ranked[0]
  if (!target) return null
  if (cmd.type === 'status') return target.s
  const res = await target.f.executeJavaScript(helperCall(cmd), cmd.type === 'pip' || cmd.type === 'toggle').catch(() => null)
  return isStatus(res) ? res : target.s
}

/** Neue Einstellungen an alle offenen Webseiten (inkl. iframes) verteilen. */
function pushToPages(cmds: MediaCommand[]): void {
  for (const wc of webContents.getAllWebContents()) {
    if (wc.isDestroyed() || wc.session === session.defaultSession) continue
    let frames: Electron.WebFrameMain[] = []
    try {
      frames = wc.mainFrame.framesInSubtree
    } catch {
      continue
    }
    for (const f of frames) for (const c of cmds) void f.executeJavaScript(helperCall(c)).catch(() => undefined)
  }
}

export function cleanMediaSettings(clean: Partial<Settings>): void {
  if ('mediaDevices' in clean) {
    const ref = (r: unknown): DevicePrefs['output'] => {
      const x = r as { label?: unknown; nth?: unknown } | null
      return x && typeof x.label === 'string' && x.label.trim() ? { label: x.label.slice(0, 200), nth: Math.max(0, Math.min(20, Math.round(Number(x.nth) || 0))) } : null
    }
    const d = clean.mediaDevices as Partial<DevicePrefs> | undefined
    clean.mediaDevices = { output: ref(d?.output), input: ref(d?.input), camera: ref(d?.camera) }
  }
  if ('mediaFx' in clean) {
    const f = clean.mediaFx as Partial<MediaFx> | undefined
    const n = (v: unknown, min: number, max: number, def: number): number => {
      const x = Number(v)
      return Number.isFinite(x) ? Math.max(min, Math.min(max, x)) : def
    }
    clean.mediaFx = {
      audio: {
        enabled: !!f?.audio?.enabled,
        eq: Array.from({ length: 10 }, (_, i) => n(f?.audio?.eq?.[i], -12, 12, 0)),
        boost: n(f?.audio?.boost, 100, 300, 100),
        voice: n(f?.audio?.voice, 0, 1, 0)
      },
      video: {
        enabled: !!f?.video?.enabled,
        brightness: n(f?.video?.brightness, 0.5, 1.5, 1),
        contrast: n(f?.video?.contrast, 0.5, 1.5, 1),
        saturation: n(f?.video?.saturation, 0, 2, 1),
        sharpen: n(f?.video?.sharpen, 0, 1, 0)
      },
      camera: {
        enabled: !!f?.camera?.enabled,
        auto: f?.camera?.auto !== false,
        brightness: n(f?.camera?.brightness, -1, 1, 0),
        contrast: n(f?.camera?.contrast, 0.5, 1.5, 1),
        saturation: n(f?.camera?.saturation, 0, 2, 1),
        warmth: n(f?.camera?.warmth, -1, 1, 0),
        sharpen: n(f?.camera?.sharpen, 0, 1, 0.3),
        denoise: n(f?.camera?.denoise, 0, 1, 0.5),
        soft: n(f?.camera?.soft, 0, 1, 0),
        filter: CAMERA_FILTERS.includes(f?.camera?.filter as CameraFilter) ? (f!.camera!.filter as CameraFilter) : 'none',
        faceLight: f?.camera?.faceLight !== false,
        hdr: n(f?.camera?.hdr, 0, 1, 0.5),
        background: CAMERA_BG.includes(f?.camera?.background as CameraBackground) ? (f!.camera!.background as CameraBackground) : 'none',
        bgBlur: n(f?.camera?.bgBlur, 0, 1, 0.6),
        bgColor: /^#[0-9a-f]{6}$/i.test(String(f?.camera?.bgColor)) ? String(f!.camera!.bgColor) : '#2b2f3a',
        bgImage: /^[a-f0-9]{16}$/.test(String(f?.camera?.bgImage)) ? String(f!.camera!.bgImage) : null,
        framing: !!f?.camera?.framing,
        zoom: n(f?.camera?.zoom, 1, 2.5, 1),
        mirror: !!f?.camera?.mirror,
        flip: !!f?.camera?.flip,
        superRes: f?.camera?.superRes !== false,
        flicker: !!f?.camera?.flicker
      }
    }
  }
}

/** Nach dem Speichern der Einstellungen aufrufen. */
export function onMediaSettingsChanged(patch: Partial<Settings>, next: Settings): void {
  const cmds: MediaCommand[] = []
  if (patch.mediaDevices) cmds.push({ type: 'devices', prefs: next.mediaDevices })
  if (patch.mediaFx) cmds.push({ type: 'fx', fx: next.mediaFx })
  if (cmds.length) pushToPages(cmds)
}

type Handle = <T extends unknown[], R>(channel: string, fn: (win: BrowserWindow, ...args: T) => R | Promise<R>) => void

export function initMedia(handle: Handle): void {
  serve()
  ipcMain.on(WEB_IPC.mediaInit, (e) => {
    const s = settingsStore.get()
    e.returnValue = { prefs: s.mediaDevices, fx: s.mediaFx }
  })
  handle(IPC.mediaCommand, (_w, id: number, cmd: MediaCommand) => sendCommand(Number(id), cmd))
  handle(IPC.mediaPick, async (win) => {
    const res = await dialog.showOpenDialog(win, {
      title: 'Video- oder Audiodateien öffnen',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Video & Audio', extensions: MEDIA_EXTENSIONS },
        { name: 'Alle Dateien', extensions: ['*'] }
      ]
    })
    return res.canceled ? [] : res.filePaths.map(entry)
  })
  handle(IPC.mediaOpenExternal, async (_w, path: string) => {
    // nur Dateien, die du vorher selbst im Player geöffnet hast
    if ([...files.values()].includes(String(path))) await shell.openPath(String(path))
  })
  handle(IPC.mediaFileUrl, (_w, path: string) => {
    const p = String(path)
    return existsSync(p) && MEDIA_EXTENSIONS.includes(extname(p).slice(1).toLowerCase()) ? entry(p) : null
  })
}
