import { app, dialog, shell, type BrowserWindow, type DownloadItem, type Session, type WebContents } from 'electron'
import { execFile } from 'node:child_process'
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { IPC, type DownloadEntry } from '@shared/types'
import { ARCHIVE_RE, DANGEROUS_RE, createArchive, extractArchive, inspectArchive } from './archive'
import { settingsStore } from './settings'

/**
 * Downloads mit Prüfung:
 * 1. Speichert in den Windows-Download-Ordner und markiert die Datei als „aus dem Internet“
 *    (Mark of the Web) – Windows SmartScreen prüft sie dann beim Öffnen.
 * 2. Getarnte Dateien („rechnung.pdf.exe“) → gefährlich.
 * 3. Archive: Zipbomben-Prüfung über das Inhaltsverzeichnis (ohne zu entpacken),
 *    enthaltene Programme werden genannt.
 * 4. Windows Defender (auf jedem Windows vorhanden) scannt die Datei; findet er etwas,
 *    stellt er sie selbst unter Quarantäne.
 */

const DISGUISED_RE = /\.(pdf|docx?|xlsx?|pptx?|txt|rtf|jpe?g|png|gif|mp[34]|mov|avi|zip|rar)\s*\.(exe|scr|bat|cmd|com|pif|vbs|js|jse|wsf|ps1|msi|lnk|hta)$/i

interface Deps {
  handle: <T extends unknown[], R>(channel: string, fn: (win: BrowserWindow, ...args: T) => R | Promise<R>) => void
  broadcast: (channel: string, ...args: unknown[]) => void
  /** angeklickter PDF-Link (keine „Anhang“-Datei): nach der Prüfung im PDF-Editor öffnen */
  openPdf?: (contents: WebContents | undefined, path: string) => void
}

const list: DownloadEntry[] = []
const items = new Map<string, DownloadItem>()
let deps: Deps | null = null
let emitTimer: NodeJS.Timeout | null = null
let nextId = 1

function emit(now = false): void {
  if (!deps) return
  if (emitTimer && !now) return
  if (emitTimer) clearTimeout(emitTimer)
  emitTimer = setTimeout(() => {
    emitTimer = null
    deps?.broadcast(IPC.downloadsChanged, list)
  }, now ? 0 : 250)
}

function uniquePath(dir: string, name: string): string {
  const ext = extname(name)
  const stem = basename(name, ext)
  const taken = new Set(existsSync(dir) ? readdirSync(dir).map((n) => n.toLowerCase()) : [])
  let candidate = name
  for (let i = 1; taken.has(candidate.toLowerCase()); i++) candidate = `${stem} (${i})${ext}`
  return join(dir, candidate)
}

// ------------------------------------------------------------------ Windows Defender
function findDefender(): string | null {
  const platform = join(process.env.ProgramData ?? 'C:\\ProgramData', 'Microsoft', 'Windows Defender', 'Platform')
  try {
    const versions = readdirSync(platform).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
    for (const v of versions) {
      const exe = join(platform, v, 'MpCmdRun.exe')
      if (existsSync(exe)) return exe
    }
  } catch {
    /* kein Platform-Ordner */
  }
  const classic = join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Windows Defender', 'MpCmdRun.exe')
  return existsSync(classic) ? classic : null
}

/** 'clean' | 'threat' | 'unavailable' */
function defenderScan(file: string): Promise<'clean' | 'threat' | 'unavailable'> {
  const exe = findDefender()
  if (!exe) return Promise.resolve('unavailable')
  return new Promise((resolve) => {
    execFile(exe, ['-Scan', '-ScanType', '3', '-File', file], { timeout: 180_000, windowsHide: true }, (err) => {
      const code = err ? (err as { code?: unknown }).code : 0
      if (code === 0) resolve('clean')
      else if (code === 2) resolve('threat')
      else resolve('unavailable') // z. B. anderer Virenscanner aktiv, Defender deaktiviert
    })
  })
}

/** „Mark of the Web“: Windows weiß, dass die Datei aus dem Internet stammt (SmartScreen, Office-Schutzansicht). */
function markOfTheWeb(file: string, url: string): void {
  try {
    const safeUrl = /^https?:/i.test(url) ? url.replace(/[\r\n]/g, '') : ''
    writeFileSync(`${file}:Zone.Identifier`, `[ZoneTransfer]\r\nZoneId=3\r\n${safeUrl ? `HostUrl=${safeUrl}\r\n` : ''}`)
  } catch {
    /* Laufwerk ohne NTFS-Datenströme (z. B. exFAT) */
  }
}

async function check(entry: DownloadEntry): Promise<void> {
  const notes: string[] = []
  let status: DownloadEntry['check']['status'] = 'clean'
  const raise = (s: 'warn' | 'danger'): void => {
    if (s === 'danger' || status !== 'danger') status = s
  }
  entry.check = { status: 'checking', notes: ['Wird geprüft …'] }
  emit(true)

  if (DISGUISED_RE.test(entry.filename)) {
    raise('danger')
    notes.push('Getarnte Programmdatei: sieht aus wie ein Dokument, ist aber ein Programm.')
  } else if (DANGEROUS_RE.test(entry.filename)) {
    raise('warn')
    notes.push('Programm/Skript – nur öffnen, wenn du der Quelle vertraust.')
  }

  if (ARCHIVE_RE.test(entry.filename) && existsSync(entry.path)) {
    try {
      const r = await inspectArchive(entry.path)
      if (r.bomb) {
        raise('danger')
        notes.push(`Mögliche Zipbombe: ${r.bomb}.`)
      } else if (r.unreadable) notes.push('Inhalt nicht lesbar (verschlüsselt oder beschädigt).')
      else notes.push(`${r.files} Dateien, entpackt ${formatSize(r.total)}.`)
      if (r.executables.length) {
        raise('warn')
        notes.push(`Enthält Programme: ${r.executables.slice(0, 3).join(', ')}${r.executables.length > 3 ? ' …' : ''}`)
      }
    } catch {
      notes.push('Archiv konnte nicht geprüft werden.')
    }
  }

  const av = existsSync(entry.path) ? await defenderScan(entry.path) : 'threat'
  if (av === 'threat' || !existsSync(entry.path)) {
    raise('danger')
    notes.unshift(existsSync(entry.path) ? 'Windows Defender hat eine Bedrohung gefunden!' : 'Windows Defender hat die Datei als Bedrohung entfernt.')
    entry.removed = !existsSync(entry.path)
  } else if (av === 'clean') notes.push('Windows Defender: keine Bedrohung gefunden.')
  else notes.push('Windows Defender nicht verfügbar – Datei nicht auf Viren gescannt.')

  entry.check = { status, notes }
  emit(true)
}

function formatSize(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1).replace('.', ',')} GB`
  return `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`
}

/** Adressen von PDF-Links, die statt im Chromium-Betrachter im PDF-Werkzeug aufgehen sollen */
const pdfLinks = new Set<string>()

export function attachDownloads(ses: Session): void {
  // Angeklickte PDF-Links (Hauptfenster einer Seite) als Download umleiten; nach der Prüfung
  // öffnet sie das PDF-Werkzeug. PDFs in eingebetteten Rahmen zeigt weiter Chromium an.
  ses.webRequest.onHeadersReceived({ urls: ['http://*/*', 'https://*/*'] }, (d, callback) => {
    const headers = d.responseHeaders
    if (d.resourceType !== 'mainFrame' || d.method !== 'GET' || d.statusCode < 200 || d.statusCode >= 300 || !headers) return callback({})
    const get = (name: string): string => Object.entries(headers).find(([k]) => k.toLowerCase() === name)?.[1]?.[0] ?? ''
    if (!/^application\/(x-)?pdf/i.test(get('content-type')) || /^\s*attachment/i.test(get('content-disposition'))) return callback({})
    const next: Record<string, string[]> = {}
    for (const [k, v] of Object.entries(headers)) if (k.toLowerCase() !== 'content-disposition') next[k] = v
    next['Content-Disposition'] = ['attachment']
    pdfLinks.add(d.url)
    if (pdfLinks.size > 50) pdfLinks.delete(pdfLinks.values().next().value!)
    callback({ responseHeaders: next })
  })

  ses.on('will-download', (_e, item, contents) => {
    const inlinePdf = pdfLinks.delete(item.getURL())
    const dir = app.getPath('downloads')
    const path = uniquePath(dir, item.getFilename() || 'download')
    item.setSavePath(path)
    const entry: DownloadEntry = {
      id: String(nextId++),
      url: item.getURL(),
      filename: basename(path),
      path,
      received: 0,
      total: item.getTotalBytes(),
      state: 'progress',
      started: Date.now(),
      check: { status: 'pending', notes: [] },
      archive: ARCHIVE_RE.test(path)
    }
    list.unshift(entry)
    if (list.length > 50) list.pop()
    items.set(entry.id, item)
    emit(true)
    item.on('updated', (_ev, state) => {
      entry.received = item.getReceivedBytes()
      entry.total = item.getTotalBytes()
      entry.state = state === 'interrupted' ? 'interrupted' : item.isPaused() ? 'paused' : 'progress'
      emit()
    })
    item.once('done', (_ev, state) => {
      items.delete(entry.id)
      entry.received = item.getReceivedBytes()
      entry.state = state === 'completed' ? 'completed' : state === 'cancelled' ? 'cancelled' : 'interrupted'
      emit(true)
      if (state !== 'completed') return
      markOfTheWeb(path, entry.url)
      const checked = settingsStore.get().downloadScan
        ? check(entry)
        : Promise.resolve().then(() => {
            entry.check = { status: 'skipped', notes: ['Prüfung ist ausgeschaltet.'] }
            emit(true)
          })
      if (inlinePdf)
        void checked.then(() => {
          if (entry.check.status !== 'danger' && !entry.removed) deps?.openPdf?.(contents && !contents.isDestroyed() ? contents : undefined, entry.path)
        })
    })
  })
}

const byId = (id: string): DownloadEntry | undefined => list.find((d) => d.id === String(id))

export function initDownloads(d: Deps): void {
  deps = d
  const { handle } = d
  handle(IPC.downloadsList, () => list)
  handle(IPC.downloadsOpen, async (_w, id: string) => {
    const e = byId(id)
    if (!e || e.state !== 'completed' || e.check.status === 'danger' || e.check.status === 'checking') return 'Datei kann gerade nicht geöffnet werden.'
    return (await shell.openPath(e.path)) || null
  })
  handle(IPC.downloadsShow, (_w, id: string) => {
    const e = byId(id)
    if (e && existsSync(e.path)) shell.showItemInFolder(e.path)
    else shell.openPath(app.getPath('downloads'))
  })
  handle(IPC.downloadsCancel, (_w, id: string) => items.get(String(id))?.cancel())
  handle(IPC.downloadsDelete, async (_w, id: string) => {
    const e = byId(id)
    if (!e) return list
    if (existsSync(e.path)) await shell.trashItem(e.path).catch(() => undefined) // Papierkorb, nicht endgültig
    list.splice(list.indexOf(e), 1)
    emit(true)
    return list
  })
  handle(IPC.downloadsClear, () => {
    for (let i = list.length - 1; i >= 0; i--) if (list[i].state !== 'progress' && list[i].state !== 'paused') list.splice(i, 1)
    emit(true)
    return list
  })

  // ---------------------------------------------------------------- Archiv-Werkzeug
  handle(IPC.archiveExtract, async (_w, id: string) => {
    const e = byId(id)
    if (!e || e.check.status === 'danger') return { ok: false, message: 'Diese Datei wird aus Sicherheitsgründen nicht entpackt.' }
    try {
      const dest = await extractArchive(e.path)
      void shell.openPath(dest)
      return { ok: true, message: `Entpackt nach ${dest}` }
    } catch (err) {
      return { ok: false, message: (err as Error).message }
    }
  })
  handle(IPC.archivePickExtract, async (win) => {
    const res = await dialog.showOpenDialog(win, {
      title: 'Archiv entpacken',
      properties: ['openFile'],
      filters: [{ name: 'Archive', extensions: ['zip', '7z', 'rar', 'tar', 'gz', 'tgz', 'xz', 'bz2'] }]
    })
    if (res.canceled || !res.filePaths[0]) return null
    try {
      const dest = await extractArchive(res.filePaths[0])
      void shell.openPath(dest)
      return { ok: true, message: `Entpackt nach ${dest}` }
    } catch (err) {
      return { ok: false, message: (err as Error).message }
    }
  })
  handle(IPC.archivePickCreate, async (win, mode: 'files' | 'folder', format: 'zip' | '7z') => {
    const fmt = format === '7z' ? '7z' : 'zip'
    const pick = await dialog.showOpenDialog(win, {
      title: mode === 'folder' ? 'Ordner zum Packen wählen' : 'Dateien zum Packen wählen',
      properties: mode === 'folder' ? ['openDirectory'] : ['openFile', 'multiSelections']
    })
    if (pick.canceled || !pick.filePaths.length) return null
    const first = pick.filePaths[0]
    const suggested = pick.filePaths.length === 1 ? basename(first, extname(first)) : basename(join(first, '..'))
    const save = await dialog.showSaveDialog(win, {
      title: 'Archiv speichern',
      defaultPath: uniquePath(join(first, '..'), `${suggested}.${fmt}`),
      filters: [{ name: fmt === '7z' ? '7-Zip-Archiv' : 'ZIP-Archiv', extensions: [fmt] }]
    })
    if (save.canceled || !save.filePath) return null
    try {
      const out = await createArchive(pick.filePaths, /\.(zip|7z)$/i.test(save.filePath) ? save.filePath : `${save.filePath}.${fmt}`)
      shell.showItemInFolder(out)
      return { ok: true, message: `Gepackt: ${out}` }
    } catch (err) {
      return { ok: false, message: (err as Error).message }
    }
  })
}
