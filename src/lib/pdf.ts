import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { degrees, PDFDocument, rgb } from 'pdf-lib'

/**
 * PDF-Helfer für die Oberfläche.
 * - pdf.js (Anzeige, Formulare, Kommentare) mit lokalem Worker; Schriften, CMaps und
 *   WASM kommen per IPC aus dem Programmordner – nichts aus dem Internet.
 * - pdf-lib für Seiten-Werkzeuge: zusammenfügen, trennen, drehen, löschen, sortieren,
 *   leere Seite, Bilder → PDF, komprimieren.
 */

GlobalWorkerOptions.workerSrc = workerUrl

const ASSET_DIR: Record<string, string> = { cMapUrl: 'cmaps', standardFontDataUrl: 'standard_fonts', wasmUrl: 'wasm' }

/** Liefert pdf.js seine Zusatzdaten über den Hauptprozess (statt fetch auf file://). */
class IpcBinaryDataFactory {
  async fetch({ kind, filename }: { kind: string; filename: string }): Promise<Uint8Array> {
    const dir = ASSET_DIR[kind]
    if (!dir) throw new Error(`Unbekannte PDF-Ressource: ${kind}`)
    return window.browser.pdf.asset(dir, filename)
  }
}

export interface OpenOptions {
  password?: string
}

/** PDF für pdf.js laden. pdf.js übernimmt den Puffer – deshalb immer eine Kopie übergeben. */
export function loadPdf(bytes: Uint8Array, opts: OpenOptions = {}) {
  return getDocument({
    data: bytes.slice(),
    password: opts.password,
    BinaryDataFactory: IpcBinaryDataFactory,
    cMapUrl: 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: 'standard_fonts/',
    wasmUrl: 'wasm/',
    useWorkerFetch: false,
    enableXfa: false
  })
}

export type PdfJsDoc = PDFDocumentProxy

// ---------------------------------------------------------------- Seiten-Werkzeuge (pdf-lib)

const load = (bytes: Uint8Array): Promise<PDFDocument> => PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false })
const save = (doc: PDFDocument): Promise<Uint8Array> => doc.save({ useObjectStreams: true })

/** Mehrere PDFs zu einer zusammenfügen (Reihenfolge wie übergeben). */
export async function mergePdfs(parts: Uint8Array[]): Promise<Uint8Array> {
  const out = await PDFDocument.create()
  for (const bytes of parts) {
    const src = await load(bytes)
    const pages = await out.copyPages(src, src.getPageIndices())
    for (const p of pages) out.addPage(p)
  }
  return save(out)
}

/** Ausgewählte Seiten (0-basiert, in dieser Reihenfolge) als neue PDF. */
export async function extractPages(bytes: Uint8Array, indices: number[]): Promise<Uint8Array> {
  const src = await load(bytes)
  const out = await PDFDocument.create()
  const pages = await out.copyPages(src, indices)
  for (const p of pages) out.addPage(p)
  return save(out)
}

/** Seiten in neuer Reihenfolge (0-basierte Indizes; fehlende Seiten werden entfernt). */
export async function reorderPages(bytes: Uint8Array, order: number[]): Promise<Uint8Array> {
  return extractPages(bytes, order)
}

/** Seiten um ±90° drehen. */
export async function rotatePages(bytes: Uint8Array, indices: number[], delta: 90 | -90 | 180): Promise<Uint8Array> {
  const doc = await load(bytes)
  const pages = doc.getPages()
  for (const i of indices) {
    const p = pages[i]
    if (p) p.setRotation(degrees((((p.getRotation().angle + delta) % 360) + 360) % 360))
  }
  return save(doc)
}

/** Leere Seite (Größe wie die Nachbarseite) nach Index `after` einfügen (-1 = ganz vorn). */
export async function insertBlankPage(bytes: Uint8Array, after: number): Promise<Uint8Array> {
  const doc = await load(bytes)
  const ref = doc.getPages()[Math.max(0, after)]
  const { width, height } = ref ? ref.getSize() : { width: 595.28, height: 841.89 }
  doc.insertPage(after + 1, [width, height])
  return save(doc)
}

/** Seitenbereich wie „1-3, 5, 8-“ in 0-basierte Indizes umwandeln. */
export function parseRanges(input: string, pageCount: number): number[] | null {
  const out: number[] = []
  for (const raw of input.split(/[,;]+/)) {
    const part = raw.trim()
    if (!part) continue
    const m = /^(\d*)\s*[-–]\s*(\d*)$/.exec(part)
    let from: number, to: number
    if (m) {
      from = m[1] ? Number(m[1]) : 1
      to = m[2] ? Number(m[2]) : pageCount
    } else if (/^\d+$/.test(part)) from = to = Number(part)
    else return null
    if (from < 1 || to > pageCount || from > to) return null
    for (let i = from; i <= to; i++) out.push(i - 1)
  }
  return out.length ? out : null
}

/** Bilder (PNG/JPEG, andere werden umgewandelt) zu einer PDF – je Bild eine Seite. */
export async function imagesToPdf(images: { mime: string; bytes: Uint8Array }[], fit: 'image' | 'a4' = 'a4'): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  for (const img of images) {
    const { bytes, kind } = await normalizeImage(img)
    const embedded = kind === 'png' ? await doc.embedPng(bytes) : await doc.embedJpg(bytes)
    if (fit === 'image') {
      const page = doc.addPage([embedded.width, embedded.height])
      page.drawImage(embedded, { x: 0, y: 0, width: embedded.width, height: embedded.height })
      continue
    }
    const landscape = embedded.width > embedded.height
    const [pw, ph] = landscape ? [841.89, 595.28] : [595.28, 841.89]
    const margin = 24
    const scale = Math.min((pw - 2 * margin) / embedded.width, (ph - 2 * margin) / embedded.height, 1)
    const w = embedded.width * scale
    const h = embedded.height * scale
    const page = doc.addPage([pw, ph])
    page.drawImage(embedded, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h })
  }
  return save(doc)
}

/** PNG/JPEG direkt, alles andere (WebP, GIF, BMP) über ein Canvas in PNG umwandeln. */
async function normalizeImage(img: { mime: string; bytes: Uint8Array }): Promise<{ bytes: Uint8Array; kind: 'png' | 'jpg' }> {
  if (img.mime === 'image/png') return { bytes: img.bytes, kind: 'png' }
  if (img.mime === 'image/jpeg') return { bytes: img.bytes, kind: 'jpg' }
  const bitmap = await createImageBitmap(new Blob([img.bytes.slice()], { type: img.mime }))
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0)
  bitmap.close()
  const blob = await canvas.convertToBlob({ type: 'image/png' })
  return { bytes: new Uint8Array(await blob.arrayBuffer()), kind: 'png' }
}

export type CompressLevel = 'lossless' | 'medium' | 'strong'

/**
 * Komprimieren.
 * - lossless: Struktur aufräumen (Objekt-Streams, ungenutzte Objekte fallen weg). Text bleibt Text.
 * - medium/strong: jede Seite wird als JPEG neu gezeichnet (150/100 dpi). Viel kleiner bei Scans
 *   und Fotos, aber Text ist danach nicht mehr markierbar und Formulare werden flach.
 */
export async function compressPdf(bytes: Uint8Array, level: CompressLevel, onProgress?: (done: number, total: number) => void): Promise<Uint8Array> {
  if (level === 'lossless') {
    const src = await load(bytes)
    const out = await PDFDocument.create()
    const pages = await out.copyPages(src, src.getPageIndices())
    for (const p of pages) out.addPage(p)
    const title = src.getTitle()
    if (title) out.setTitle(title)
    return save(out)
  }
  const dpi = level === 'medium' ? 150 : 100
  const quality = level === 'medium' ? 0.75 : 0.6
  const pdf = await loadPdf(bytes).promise
  const out = await PDFDocument.create()
  try {
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n)
      const base = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: dpi / 72 })
      const canvas = document.createElement('canvas')
      canvas.width = Math.ceil(viewport.width)
      canvas.height = Math.ceil(viewport.height)
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      await page.render({ canvas, canvasContext: ctx, viewport, annotationMode: 2 /* ENABLE_FORMS → Formularwerte mit drucken */ }).promise
      const blob = await new Promise<Blob>((r, j) => canvas.toBlob((b) => (b ? r(b) : j(new Error('Bild fehlgeschlagen'))), 'image/jpeg', quality))
      const jpg = await out.embedJpg(new Uint8Array(await blob.arrayBuffer()))
      const p = out.addPage([base.width, base.height])
      p.drawImage(jpg, { x: 0, y: 0, width: base.width, height: base.height })
      page.cleanup()
      canvas.width = canvas.height = 0
      onProgress?.(n, pdf.numPages)
    }
  } finally {
    void pdf.loadingTask.destroy()
  }
  return save(out)
}

/** Neue leere PDF (eine A4-Seite) – z. B. um daraus ein Formular zu basteln. */
export async function blankPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const page = doc.addPage([595.28, 841.89])
  page.drawRectangle({ x: 0, y: 0, width: 1, height: 1, color: rgb(1, 1, 1), opacity: 0 })
  return save(doc)
}

export const formatBytes = (n: number): string =>
  n >= 1024 ** 2 ? `${(n / 1024 ** 2).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(n / 1024))} KB`
