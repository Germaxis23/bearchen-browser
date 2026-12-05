import { app, dialog, safeStorage, shell, type BrowserWindow } from 'electron'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { IPC, type PdfFile, type PdfSignature } from '@shared/types'

/**
 * PDF-Werkzeug (Hauptprozess-Seite):
 * - Dateien wählen, lesen und speichern. Bearbeitet wird komplett in der Oberfläche
 *   (pdf.js zum Anzeigen/Ausfüllen/Kommentieren, pdf-lib für Seiten-Werkzeuge).
 * - Liefert die lokal mitgelieferten Daten von pdf.js (Schriften, CMaps, WASM) –
 *   nichts wird aus dem Internet nachgeladen.
 * - Unterschriften werden verschlüsselt (safeStorage / Windows-DPAPI) in userData abgelegt.
 */

const MAX_PDF = 1024 * 1024 * 1024 // 1 GB
const MAX_IMAGE = 64 * 1024 * 1024
const IMAGE_MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp' }
const ASSET_DIRS = new Set(['cmaps', 'standard_fonts', 'wasm'])

type Handle = <T extends unknown[], R>(channel: string, fn: (win: BrowserWindow, ...args: T) => R | Promise<R>) => void

const isPdf = (p: string): boolean => extname(p).toLowerCase() === '.pdf'

export function pdfInfo(path: string): PdfFile | null {
  try {
    const p = String(path)
    if (!isPdf(p) || !existsSync(p)) return null
    const st = statSync(p)
    return st.isFile() ? { path: p, name: basename(p), size: st.size } : null
  } catch {
    return null
  }
}

/** Ordner mit den pdf.js-Daten: im Installer unter resources/pdfjs, beim Entwickeln direkt aus node_modules. */
function assetRoot(): string {
  return app.isPackaged ? join(process.resourcesPath, 'pdfjs') : join(app.getAppPath(), 'node_modules', 'pdfjs-dist')
}

function uniquePath(dir: string, name: string): string {
  const ext = extname(name)
  const stem = basename(name, ext)
  let p = join(dir, name)
  for (let i = 2; existsSync(p); i++) p = join(dir, `${stem} (${i})${ext}`)
  return p
}

const safeName = (name: string, ext = '.pdf'): string => {
  const clean = String(name || 'Dokument').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Dokument'
  return clean.toLowerCase().endsWith(ext) ? clean : `${clean}${ext}`
}

const toBytes = (data: unknown): Uint8Array => {
  if (data instanceof Uint8Array) return data
  if (data instanceof ArrayBuffer) return new Uint8Array(data)
  throw new Error('Ungültige Daten')
}

// ---------------------------------------------------------------- Unterschriften

const sigFile = (): string => join(app.getPath('userData'), 'signatures.vault')
let sigCache: PdfSignature[] | null = null

function loadSignatures(): PdfSignature[] {
  if (sigCache) return sigCache
  sigCache = []
  const file = sigFile()
  if (!existsSync(file) || !safeStorage.isEncryptionAvailable()) return sigCache
  try {
    const parsed = JSON.parse(safeStorage.decryptString(readFileSync(file))) as unknown
    if (Array.isArray(parsed)) {
      sigCache = parsed.filter(
        (s): s is PdfSignature => !!s && typeof s.id === 'string' && typeof s.name === 'string' && typeof s.dataUrl === 'string' && s.dataUrl.startsWith('data:image/png;base64,')
      )
    }
  } catch (err) {
    console.error('[pdf] Unterschriften nicht lesbar:', err)
    renameSync(file, `${file}.unlesbar-${Date.now()}`)
  }
  return sigCache
}

function storeSignatures(list: PdfSignature[]): PdfSignature[] {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Verschlüsselung ist auf diesem PC nicht verfügbar – Unterschrift wird nicht gespeichert.')
  const file = sigFile()
  writeFileSync(`${file}.tmp`, safeStorage.encryptString(JSON.stringify(list)))
  renameSync(`${file}.tmp`, file)
  sigCache = list
  return list
}

// ---------------------------------------------------------------- IPC

export function initPdf({ handle }: { handle: Handle }): void {
  handle(IPC.pdfPick, async (win, multi: boolean) => {
    const res = await dialog.showOpenDialog(win, {
      title: multi ? 'PDF-Dateien wählen' : 'PDF öffnen',
      properties: multi ? ['openFile', 'multiSelections'] : ['openFile'],
      filters: [{ name: 'PDF-Dokumente', extensions: ['pdf'] }]
    })
    if (res.canceled) return []
    return res.filePaths.map(pdfInfo).filter((f): f is PdfFile => !!f)
  })

  handle(IPC.pdfInfo, (_w, path: string) => pdfInfo(path))

  handle(IPC.pdfRead, async (_w, path: string) => {
    const info = pdfInfo(path)
    if (!info) throw new Error('Keine PDF-Datei gefunden.')
    if (info.size > MAX_PDF) throw new Error('Die PDF ist größer als 1 GB.')
    return new Uint8Array(await readFile(info.path))
  })

  handle(IPC.pdfSave, async (win, data: unknown, suggestedName: string, path?: string, saveAs?: boolean) => {
    const bytes = toBytes(data)
    let target = !saveAs && path && isPdf(String(path)) && existsSync(dirname(String(path))) ? String(path) : null
    if (!target) {
      const res = await dialog.showSaveDialog(win, {
        title: 'PDF speichern',
        defaultPath: uniquePath(path && existsSync(dirname(String(path))) ? dirname(String(path)) : app.getPath('documents'), safeName(suggestedName)),
        filters: [{ name: 'PDF-Dokument', extensions: ['pdf'] }]
      })
      if (res.canceled || !res.filePath) return null
      target = isPdf(res.filePath) ? res.filePath : `${res.filePath}.pdf`
    }
    // erst in eine Hilfsdatei, dann umbenennen: bricht das Schreiben ab, bleibt das Original heil
    await writeFile(`${target}.baerchen-tmp`, bytes)
    renameSync(`${target}.baerchen-tmp`, target)
    return pdfInfo(target)
  })

  handle(IPC.pdfSaveMany, async (win, files: { name: string; bytes: unknown }[]) => {
    if (!Array.isArray(files) || !files.length) return null
    const res = await dialog.showOpenDialog(win, { title: 'Ordner für die Dateien wählen', properties: ['openDirectory', 'createDirectory'] })
    if (res.canceled || !res.filePaths[0]) return null
    const dir = res.filePaths[0]
    let first = ''
    for (const f of files) {
      const p = uniquePath(dir, safeName(f.name))
      await writeFile(p, toBytes(f.bytes))
      first ||= p
    }
    if (first) shell.showItemInFolder(first)
    return dir
  })

  handle(IPC.pdfPickImages, async (win, multi: boolean) => {
    const res = await dialog.showOpenDialog(win, {
      title: multi ? 'Bilder wählen' : 'Bild wählen',
      properties: multi ? ['openFile', 'multiSelections'] : ['openFile'],
      filters: [{ name: 'Bilder', extensions: Object.keys(IMAGE_MIME) }]
    })
    if (res.canceled) return []
    const out: { name: string; mime: string; bytes: Uint8Array }[] = []
    for (const p of res.filePaths) {
      const mime = IMAGE_MIME[extname(p).slice(1).toLowerCase()]
      if (!mime || statSync(p).size > MAX_IMAGE) continue
      out.push({ name: basename(p), mime, bytes: new Uint8Array(await readFile(p)) })
    }
    return out
  })

  handle(IPC.pdfAsset, async (_w, kind: string, filename: string) => {
    const dir = String(kind)
    const name = basename(String(filename))
    if (!ASSET_DIRS.has(dir) || !/^[\w.+-]+$/.test(name)) throw new Error('Unbekannte PDF-Ressource')
    return new Uint8Array(await readFile(join(assetRoot(), dir, name)))
  })

  handle(IPC.pdfSignatures, () => loadSignatures())
  handle(IPC.pdfSignatureSave, (_w, name: string, dataUrl: string) => {
    const url = String(dataUrl)
    if (!url.startsWith('data:image/png;base64,') || url.length > 4 * 1024 * 1024) throw new Error('Ungültige Unterschrift')
    const list = [...loadSignatures(), { id: randomUUID(), name: String(name || 'Unterschrift').slice(0, 60), dataUrl: url }].slice(-12)
    return storeSignatures(list)
  })
  handle(IPC.pdfSignatureRemove, (_w, id: string) => storeSignatures(loadSignatures().filter((s) => s.id !== String(id))))
}
