import { useCallback, useEffect, useRef, useState } from 'react'
import { AnnotationEditorParamsType, AnnotationEditorType, AnnotationMode } from 'pdfjs-dist'
import { EventBus, PDFFindController, PDFLinkService, PDFViewer } from 'pdfjs-dist/web/pdf_viewer.mjs'
import 'pdfjs-dist/web/pdf_viewer.css'
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Combine,
  FileDown,
  FileImage,
  FilePlus2,
  FileText,
  FolderOpen,
  Highlighter,
  ImagePlus,
  Loader2,
  Lock,
  Minimize2,
  MousePointer2,
  PanelLeft,
  PenLine,
  Pencil,
  Redo2,
  RotateCw,
  Save,
  Scissors,
  Search,
  Signature,
  Square,
  Trash2,
  Type,
  Undo2,
  Wrench,
  ZoomIn,
  ZoomOut
} from 'lucide-react'
import type { PdfFile } from '@shared/types'
import {
  compressPdf,
  extractPages,
  imagesToPdf,
  insertBlankPage,
  loadPdf,
  mergePdfs,
  reorderPages,
  rotatePages,
  blankPdf,
  formatBytes,
  type PdfJsDoc
} from '@/lib/pdf'
import { PdfThumbs } from './PdfThumbs'
import { SignatureDialog } from './SignatureDialog'
import { CompressDialog, MergeDialog, SplitDialog, type MergeItem } from './PdfDialogs'
import { Popover } from '../Popover'

/**
 * PDF-Tab: lesen, Formulare ausfüllen, kommentieren, unterschreiben und Seiten bearbeiten.
 * Anzeige, Formulare und Kommentare (Text, Stift, Markieren, Bilder) kommen von pdf.js –
 * sie landen beim Speichern als echte PDF-Anmerkungen in der Datei.
 * Seiten-Werkzeuge (drehen, löschen, sortieren, trennen, zusammenfügen, komprimieren) über pdf-lib.
 */

interface Doc {
  bytes: Uint8Array
  name: string
  /** Pfad auf der Festplatte (null = noch nie gespeichert) */
  path: string | null
}

interface Props {
  file: PdfFile | null
  active: boolean
  onTitle: (title: string, dirty: boolean) => void
  onOpenUrl: (url: string) => void
}

type Mode = 'none' | 'text' | 'ink' | 'highlight'
const MODE_TYPE: Record<Mode, number> = {
  none: AnnotationEditorType.NONE,
  text: AnnotationEditorType.FREETEXT,
  ink: AnnotationEditorType.INK,
  highlight: AnnotationEditorType.HIGHLIGHT
}
const COLORS = ['#111827', '#1d4ed8', '#b91c1c', '#15803d', '#f59e0b', '#ffffff']
const HIGHLIGHTS = 'yellow=#FFFF98,green=#53FFBC,blue=#80EBFF,pink=#FFCBE6,red=#FF4F5F'
const HL_COLORS = ['#FFFF98', '#53FFBC', '#80EBFF', '#FFCBE6', '#FF4F5F']
const ZOOMS: [string, string][] = [
  ['page-width', 'Seitenbreite'],
  ['page-fit', 'Ganze Seite'],
  ['0.5', '50 %'],
  ['0.75', '75 %'],
  ['1', '100 %'],
  ['1.25', '125 %'],
  ['1.5', '150 %'],
  ['2', '200 %'],
  ['3', '300 %']
]

/** Ausschnitt der pdf.js-Editor-API, den wir nutzen */
type StampLike = { width: number | null; height: number | null; x: number; y: number; pageDimensions: [number, number]; setDims(): void; fixAndSetPosition(): void }
type UiManager = {
  updateParams(type: number, value: unknown): void
  currentLayer: { pageIndex: number } | null
  getEditors(pageIndex: number): Iterable<StampLike>
  undo(): void
  redo(): void
  delete(): void
  hasSelection: boolean
}

/** data:-URL → File (ohne fetch, damit die Content-Security-Policy nicht greift) */
const dataUrlToFile = async (dataUrl: string, name: string): Promise<File> => {
  const bin = atob(dataUrl.slice(dataUrl.indexOf(',') + 1))
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new File([bytes], name, { type: 'image/png' })
}
const stem = (name: string): string => name.replace(/\.pdf$/i, '')

export function PdfTab({ file, active, onTitle, onOpenUrl }: Props) {
  const api = window.browser.pdf
  const containerRef = useRef<HTMLDivElement>(null)
  const viewerRef = useRef<PDFViewer | null>(null)
  const busRef = useRef<EventBus | null>(null)
  const linkRef = useRef<PDFLinkService | null>(null)
  const uiRef = useRef<UiManager | null>(null)
  const pdfRef = useRef<PdfJsDoc | null>(null)

  const [doc, setDoc] = useState<Doc | null>(null)
  const [pdf, setPdf] = useState<PdfJsDoc | null>(null)
  const [version, setVersion] = useState(0)
  const [dirty, setDirty] = useState(false)
  const [page, setPage] = useState(1)
  const [pageInput, setPageInput] = useState('1')
  const [scale, setScale] = useState({ value: 'page-width', percent: 100 })
  const [mode, setMode] = useState<Mode>('none')
  const [textColor, setTextColor] = useState(COLORS[0])
  const [textSize, setTextSize] = useState(12)
  const [inkColor, setInkColor] = useState(COLORS[1])
  const [inkWidth, setInkWidth] = useState(2)
  const [hlColor, setHlColor] = useState(HL_COLORS[0])
  const [sidebar, setSidebar] = useState(true)
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const lastToggled = useRef<number | null>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')
  const [password, setPassword] = useState<{ retry: boolean; submit: (pw: string) => void } | null>(null)
  const [pwInput, setPwInput] = useState('')
  const [dialog, setDialog] = useState<null | 'signature' | 'merge' | 'split' | 'compress'>(null)
  const [toolsMenu, setToolsMenu] = useState<{ x: number; y: number } | null>(null)
  const [findOpen, setFindOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [matches, setMatches] = useState<{ current: number; total: number } | null>(null)
  const findInput = useRef<HTMLInputElement>(null)
  const [dragOver, setDragOver] = useState(false)

  const flash = (msg: string): void => {
    setToast(msg)
    window.setTimeout(() => setToast((t) => (t === msg ? '' : t)), 3500)
  }

  // ---------------------------------------------------------------- Viewer einmalig aufbauen
  useEffect(() => {
    const container = containerRef.current!
    const eventBus = new EventBus()
    const linkService = new PDFLinkService({ eventBus })
    const findController = new PDFFindController({ eventBus, linkService })
    const viewer = new PDFViewer({
      container,
      eventBus,
      linkService,
      findController,
      annotationMode: AnnotationMode.ENABLE_FORMS,
      annotationEditorMode: AnnotationEditorType.NONE,
      annotationEditorHighlightColors: HIGHLIGHTS,
      removePageBorders: false
    })
    linkService.setViewer(viewer)
    viewerRef.current = viewer
    busRef.current = eventBus
    linkRef.current = linkService

    eventBus.on('annotationeditoruimanager', ({ uiManager }: { uiManager: UiManager }) => (uiRef.current = uiManager))
    eventBus.on('pagechanging', ({ pageNumber }: { pageNumber: number }) => {
      setPage(pageNumber)
      setPageInput(String(pageNumber))
    })
    eventBus.on('scalechanging', ({ scale: s, presetValue }: { scale: number; presetValue?: string }) =>
      setScale({ value: presetValue || String(Math.round(s * 100) / 100), percent: Math.round(s * 100) })
    )
    eventBus.on('pagesinit', () => {
      viewer.currentScaleValue = 'page-width'
    })
    eventBus.on('updatefindmatchescount', ({ matchesCount }: { matchesCount: { current: number; total: number } }) => setMatches(matchesCount))
    eventBus.on('updatefindcontrolstate', ({ matchesCount }: { matchesCount?: { current: number; total: number } }) => matchesCount && setMatches(matchesCount))

    // Links im PDF: Webadressen als neuer Tab, interne Sprünge macht pdf.js selbst
    const onClick = (e: MouseEvent): void => {
      const a = (e.target as HTMLElement).closest?.('a[href]') as HTMLAnchorElement | null
      if (!a || !/^(https?|mailto):/i.test(a.href)) return
      e.preventDefault()
      e.stopPropagation()
      onOpenUrl(a.href)
    }
    container.addEventListener('click', onClick, true)
    // Strg + Mausrad = Zoom
    const onWheel = (e: WheelEvent): void => {
      if (!e.ctrlKey || !viewer.pdfDocument) return
      e.preventDefault()
      viewer.updateScale({ steps: e.deltaY < 0 ? 1 : -1, origin: [e.clientX, e.clientY] })
    }
    container.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      container.removeEventListener('click', onClick, true)
      container.removeEventListener('wheel', onWheel)
      void pdfRef.current?.loadingTask.destroy()
    }
  }, [])

  // ---------------------------------------------------------------- Datei laden
  const openBytes = useCallback((bytes: Uint8Array, name: string, path: string | null, markDirty = false) => {
    setDoc({ bytes, name, path })
    setDirty(markDirty)
    setSelected(new Set())
    setError('')
  }, [])

  useEffect(() => {
    if (!file) return
    setBusy('PDF wird geöffnet …')
    api
      .read(file.path)
      .then((bytes) => openBytes(bytes, file.name, file.path))
      .catch((err: Error) => setError(err.message))
      .finally(() => setBusy(''))
  }, [file?.path])

  // Dokument in pdf.js laden, sobald sich die Bytes ändern
  useEffect(() => {
    if (!doc) return
    const viewer = viewerRef.current!
    const task = loadPdf(doc.bytes)
    task.onPassword = (submit: (pw: string) => void, reason: number) => setPassword({ retry: reason === 2, submit })
    let cancelled = false
    const keepPage = pdfRef.current ? page : 1
    task.promise
      .then((loaded) => {
        if (cancelled) return void loaded.loadingTask.destroy()
        setPassword(null)
        const old = pdfRef.current
        pdfRef.current = loaded
        setPdf(loaded)
        setVersion((v) => v + 1)
        uiRef.current = null
        setMode('none')
        viewer.setDocument(loaded)
        linkRef.current!.setDocument(loaded)
        busRef.current!.on(
          'pagesloaded',
          () => {
            if (keepPage > 1) viewer.currentPageNumber = Math.min(keepPage, loaded.numPages)
          },
          { once: true }
        )
        ;(loaded.annotationStorage as unknown as { onSetModified: (() => void) | null }).onSetModified = () => setDirty(true)
        void old?.loadingTask.destroy()
      })
      .catch((err: Error) => {
        if (!cancelled && err?.name !== 'PasswordException') setError(`PDF konnte nicht geöffnet werden: ${err.message}`)
      })
    return () => {
      cancelled = true
    }
  }, [doc])

  // Tab-Titel
  useEffect(() => {
    onTitle(doc ? doc.name : 'PDF', dirty)
  }, [doc?.name, dirty])

  // ---------------------------------------------------------------- Hilfen
  /** Aktueller Stand inkl. ausgefüllter Formulare und Kommentare. */
  const currentBytes = async (): Promise<Uint8Array> => {
    const p = pdfRef.current
    if (!p) throw new Error('Kein Dokument geöffnet')
    return p.annotationStorage.size > 0 ? p.saveDocument() : p.getData()
  }

  const run = async (label: string, fn: () => Promise<void>): Promise<void> => {
    setBusy(label)
    setError('')
    try {
      await fn()
    } catch (err) {
      const msg = (err as Error).message || String(err)
      setError(/encrypt/i.test(msg) ? 'Diese PDF ist geschützt (verschlüsselt). Seiten-Werkzeuge gehen hier leider nicht.' : msg)
    } finally {
      setBusy('')
    }
  }

  /** Seiten-Werkzeug anwenden: aktuellen Stand nehmen, umbauen, neu laden. */
  const transform = (label: string, fn: (bytes: Uint8Array) => Promise<Uint8Array>): Promise<void> =>
    run(label, async () => {
      const next = await fn(await currentBytes())
      setDoc((d) => (d ? { ...d, bytes: next } : d))
      setDirty(true)
      setSelected(new Set())
    })

  const targetPages = (): number[] => (selected.size ? [...selected].sort((a, b) => a - b) : [page - 1])

  const confirmDiscard = (): boolean => !dirty || window.confirm('Ungespeicherte Änderungen verwerfen?')

  // ---------------------------------------------------------------- Datei-Aktionen
  const openFile = async (): Promise<void> => {
    if (!confirmDiscard()) return
    const [f] = await api.pick(false)
    if (!f) return
    await run('PDF wird geöffnet …', async () => openBytes(await api.read(f.path), f.name, f.path))
  }

  const save = (as: boolean): Promise<void> =>
    run('Wird gespeichert …', async () => {
      if (!doc) return
      const bytes = await currentBytes()
      const saved = await api.save(bytes, doc.name, doc.path ?? undefined, as)
      if (!saved) return
      // gespeicherten Stand neu laden: weitere Änderungen bauen darauf auf
      setDoc({ bytes, name: saved.name, path: saved.path })
      setDirty(false)
      flash(`Gespeichert: ${saved.name}`)
    })

  const newBlank = (): Promise<void> =>
    run('Neue PDF …', async () => {
      if (!confirmDiscard()) return
      openBytes(await blankPdf(), 'Neues Dokument.pdf', null, true)
    })

  const fromImages = (): Promise<void> =>
    run('Bilder werden umgewandelt …', async () => {
      const imgs = await api.pickImages(true)
      if (!imgs.length) return
      if (!confirmDiscard()) return
      openBytes(await imagesToPdf(imgs), `${stem(imgs[0].name.replace(/\.\w+$/, ''))}.pdf`, null, true)
    })

  // ---------------------------------------------------------------- Bearbeiten (pdf.js-Editoren)
  const switchMode = async (m: Mode): Promise<void> => {
    const viewer = viewerRef.current
    if (!viewer?.pdfDocument) return
    setMode(m)
    viewer.annotationEditorMode = { mode: MODE_TYPE[m] }
  }

  // Farben/Größen an den Editor geben, sobald der Modus aktiv ist
  useEffect(() => {
    const ui = uiRef.current
    if (!ui) return
    const t = window.setTimeout(() => {
      if (mode === 'text') {
        ui.updateParams(AnnotationEditorParamsType.FREETEXT_COLOR, textColor)
        ui.updateParams(AnnotationEditorParamsType.FREETEXT_SIZE, textSize)
      } else if (mode === 'ink') {
        ui.updateParams(AnnotationEditorParamsType.INK_COLOR, inkColor)
        ui.updateParams(AnnotationEditorParamsType.INK_THICKNESS, inkWidth)
      } else if (mode === 'highlight') ui.updateParams(AnnotationEditorParamsType.HIGHLIGHT_COLOR, hlColor)
    }, 60)
    return () => window.clearTimeout(t)
  }, [mode, textColor, textSize, inkColor, inkWidth, hlColor])

  /** Bild als verschieb- und skalierbaren Stempel auf die aktuelle Seite setzen.
   *  maxWidthPt: Breite in Punkt begrenzen (Unterschriften sollen nicht seitenbreit sein). */
  const insertImage = async (img: File, maxWidthPt?: number): Promise<void> => {
    const viewer = viewerRef.current
    if (!viewer?.pdfDocument) return
    setMode('none')
    viewer.annotationEditorMode = { mode: AnnotationEditorType.STAMP }
    // warten, bis der Stempel-Modus aktiv ist
    await new Promise<void>((resolve) => {
      busRef.current!.on('annotationeditormodechanged', () => resolve(), { once: true })
      window.setTimeout(resolve, 400)
    })
    const ui = uiRef.current
    if (!ui) return
    const pageIndex = ui.currentLayer?.pageIndex ?? page - 1
    const before = new Set(ui.getEditors(pageIndex))
    ui.updateParams(AnnotationEditorParamsType.CREATE, { bitmapFile: img })
    setDirty(true)
    if (!maxWidthPt) return
    // warten, bis pdf.js das Bild geladen und die Größe gesetzt hat, dann verkleinern (Mitte bleibt)
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => window.setTimeout(r, 50))
      const ed = [...ui.getEditors(pageIndex)].find((e) => !before.has(e))
      if (!ed?.width || !ed.height) continue
      const [pw] = ed.pageDimensions
      const f = Math.min(1, maxWidthPt / (ed.width * pw))
      if (f < 1) {
        ed.x += (ed.width * (1 - f)) / 2
        ed.y += (ed.height * (1 - f)) / 2
        ed.width *= f
        ed.height *= f
        ed.setDims()
        ed.fixAndSetPosition()
      }
      return
    }
  }

  const pickImage = async (): Promise<void> => {
    const [img] = await api.pickImages(false)
    if (img) await insertImage(new File([img.bytes.slice()], img.name, { type: img.mime }))
  }

  /** Weiße Fläche zum Abdecken (frei in Breite und Höhe ziehbar). */
  const insertCover = async (): Promise<void> => {
    const c = document.createElement('canvas')
    c.width = 240
    c.height = 60
    const ctx = c.getContext('2d')!
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, c.width, c.height)
    await insertImage(await dataUrlToFile(c.toDataURL('image/png'), 'abdeckung.png'))
    flash('Weiße Fläche eingefügt – über den Text ziehen und an den Rändern anpassen.')
  }

  // ---------------------------------------------------------------- Seiten-Werkzeuge
  const rotate = (indices: number[], delta: 90 | -90): Promise<void> => transform('Seiten werden gedreht …', (b) => rotatePages(b, indices, delta))
  const removePages = (indices: number[]): Promise<void> => {
    const count = pdfRef.current?.numPages ?? 0
    if (indices.length >= count) {
      setError('Mindestens eine Seite muss übrig bleiben.')
      return Promise.resolve()
    }
    if (!window.confirm(indices.length === 1 ? `Seite ${indices[0] + 1} löschen?` : `${indices.length} Seiten löschen?`)) return Promise.resolve()
    const drop = new Set(indices)
    return transform('Seiten werden gelöscht …', (b) => reorderPages(b, Array.from({ length: count }, (_, i) => i).filter((i) => !drop.has(i))))
  }
  const movePage = (from: number, to: number): Promise<void> => {
    const count = pdfRef.current?.numPages ?? 0
    const order = Array.from({ length: count }, (_, i) => i)
    const [it] = order.splice(from, 1)
    order.splice(to, 0, it)
    return transform('Seite wird verschoben …', (b) => reorderPages(b, order))
  }

  const doMerge = async (items: MergeItem[]): Promise<void> => {
    await run('PDFs werden zusammengefügt …', async () => {
      const parts: Uint8Array[] = []
      for (const it of items) parts.push(it.file ? await api.read(it.file.path) : await currentBytes())
      const merged = await mergePdfs(parts)
      openBytes(merged, `${stem(doc?.name ?? items[0].name)} (zusammengefügt).pdf`, null, true)
      setDialog(null)
      flash(`${items.length} Dateien zusammengefügt – zum Behalten „Speichern“ klicken.`)
    })
  }

  const doSplit = async (_mode: string, groups: number[][]): Promise<void> => {
    await run('Seiten werden extrahiert …', async () => {
      const bytes = await currentBytes()
      const base = stem(doc?.name ?? 'Dokument')
      const label = (g: number[]): string => (g.length === 1 ? `S. ${g[0] + 1}` : `S. ${g[0] + 1}-${g[g.length - 1] + 1}`)
      if (groups.length === 1) {
        const out = await extractPages(bytes, groups[0])
        const saved = await api.save(out, `${base} (${label(groups[0])}).pdf`)
        if (saved) flash(`Gespeichert: ${saved.name}`)
      } else {
        const files = []
        for (const g of groups) files.push({ name: `${base} (${label(g)}).pdf`, bytes: await extractPages(bytes, g) })
        const dir = await api.saveMany(files)
        if (dir) flash(`${files.length} Dateien gespeichert.`)
      }
      setDialog(null)
    })
  }

  const doCompress = async (level: 'lossless' | 'medium' | 'strong', progress: (d: number, t: number) => void): Promise<number | null> => {
    let size: number | null = null
    await run('', async () => {
      const out = await compressPdf(await currentBytes(), level, progress)
      size = out.byteLength
      if (out.byteLength < (doc?.bytes.byteLength ?? Infinity)) {
        setDoc((d) => (d ? { ...d, bytes: out, name: `${stem(d.name)} (komprimiert).pdf`, path: null } : d))
        setDirty(true)
      }
    })
    return size
  }

  // ---------------------------------------------------------------- Suche
  const find = (again: boolean, previous = false): void => {
    busRef.current?.dispatch('find', {
      source: null,
      type: again ? 'again' : '',
      query,
      caseSensitive: false,
      entireWord: false,
      highlightAll: true,
      findPrevious: previous,
      matchDiacritics: false
    })
  }
  useEffect(() => {
    if (!findOpen) return
    const t = window.setTimeout(() => find(false), 200)
    return () => window.clearTimeout(t)
  }, [query, findOpen])

  // ---------------------------------------------------------------- Tastatur
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent): void => {
      if (!e.ctrlKey || e.altKey) return
      const k = e.key.toLowerCase()
      if (k === 's' && doc) {
        e.preventDefault()
        void save(e.shiftKey)
      } else if (k === 'o') {
        e.preventDefault()
        void openFile()
      } else if (k === 'f' && pdf) {
        e.preventDefault()
        setFindOpen(true)
        window.setTimeout(() => findInput.current?.select(), 0)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // ---------------------------------------------------------------- Drag & Drop von PDFs/Bildern
  const onDrop = async (e: React.DragEvent): Promise<void> => {
    e.preventDefault()
    setDragOver(false)
    const files = [...e.dataTransfer.files]
    const pdfs = files.filter((f) => /\.pdf$/i.test(f.name))
    const imgs = files.filter((f) => /^image\/(png|jpeg|webp|gif|bmp)$/.test(f.type))
    if (pdfs.length) {
      if (!confirmDiscard()) return
      const p = window.browser.media.pathFor(pdfs[0])
      const info = p ? await api.info(p) : null
      if (info) await run('PDF wird geöffnet …', async () => openBytes(await api.read(info.path), info.name, info.path))
    } else if (imgs.length && pdf) await insertImage(imgs[0])
  }

  // ---------------------------------------------------------------- Darstellung
  const tb = 'grid size-9 shrink-0 place-items-center rounded-lg text-fg-muted transition hover:bg-surface-3 hover:text-fg disabled:pointer-events-none disabled:opacity-35'
  const tbOn = 'bg-accent/20 text-accent hover:bg-accent/25 hover:text-accent'
  const sep = <span className="mx-1 h-6 w-px shrink-0 bg-line" aria-hidden />
  const hasDoc = !!pdf && !!doc
  const modeBtn = (m: Mode, label: string, icon: React.ReactNode) => (
    <button type="button" className={`${tb} ${mode === m ? tbOn : ''}`} onClick={() => void switchMode(mode === m ? 'none' : m)} disabled={!hasDoc} aria-pressed={mode === m} title={label} aria-label={label}>
      {icon}
    </button>
  )
  const swatches = (list: string[], value: string, set: (c: string) => void) =>
    list.map((c) => (
      <button
        key={c}
        type="button"
        onClick={() => set(c)}
        className={`size-6 shrink-0 rounded-full ring-2 ring-offset-1 ring-offset-surface-1 ${value === c ? 'ring-accent' : 'ring-line'}`}
        style={{ background: c }}
        aria-label={`Farbe ${c}`}
      />
    ))

  const toolItem = (icon: React.ReactNode, label: string, action: () => void, disabled = false) => (
    <button
      type="button"
      disabled={disabled}
      onClick={() => {
        setToolsMenu(null)
        action()
      }}
      className="flex h-10 w-full items-center gap-3 rounded-lg px-3 text-left text-sm hover:bg-surface-3 disabled:opacity-40"
    >
      {icon}
      {label}
    </button>
  )

  return (
    <div className={`absolute inset-0 flex flex-col bg-surface-0 ${active ? '' : 'invisible'}`} aria-hidden={!active}>
      {/* ---------------- Werkzeugleiste */}
      <div className="flex shrink-0 items-center gap-0.5 overflow-x-auto border-b border-line bg-surface-1 px-2 py-1.5">
        <button type="button" className={tb} onClick={() => void openFile()} title="PDF öffnen (Strg+O)" aria-label="PDF öffnen">
          <FolderOpen className="size-[18px]" />
        </button>
        <button type="button" className={tb} onClick={() => void save(false)} disabled={!hasDoc} title="Speichern (Strg+S)" aria-label="Speichern">
          <Save className="size-[18px]" />
        </button>
        <button type="button" className={tb} onClick={() => void save(true)} disabled={!hasDoc} title="Speichern unter (Strg+Umschalt+S)" aria-label="Speichern unter">
          <FileDown className="size-[18px]" />
        </button>
        {sep}
        <button type="button" className={`${tb} ${sidebar ? tbOn : ''}`} onClick={() => setSidebar((s) => !s)} disabled={!hasDoc} title="Seitenleiste" aria-label="Seitenleiste ein/aus" aria-pressed={sidebar}>
          <PanelLeft className="size-[18px]" />
        </button>
        <button type="button" className={tb} onClick={() => viewerRef.current && (viewerRef.current.currentPageNumber = page - 1)} disabled={!hasDoc || page <= 1} aria-label="Vorige Seite">
          <ChevronLeft className="size-[18px]" />
        </button>
        <form
          className="flex items-center gap-1 text-sm text-fg-muted"
          onSubmit={(e) => {
            e.preventDefault()
            const n = Number(pageInput)
            if (viewerRef.current && pdf && n >= 1 && n <= pdf.numPages) viewerRef.current.currentPageNumber = n
            else setPageInput(String(page))
          }}
        >
          <input
            value={pageInput}
            onChange={(e) => setPageInput(e.target.value.replace(/\D/g, ''))}
            disabled={!hasDoc}
            className="h-8 w-11 rounded-md bg-surface-2 text-center text-sm text-fg tabular-nums ring-1 ring-line focus:outline-none focus:ring-2 focus:ring-accent"
            aria-label="Seitenzahl"
          />
          <span className="whitespace-nowrap tabular-nums">/ {pdf?.numPages ?? 0}</span>
        </form>
        <button type="button" className={tb} onClick={() => viewerRef.current && (viewerRef.current.currentPageNumber = page + 1)} disabled={!hasDoc || page >= (pdf?.numPages ?? 0)} aria-label="Nächste Seite">
          <ChevronRight className="size-[18px]" />
        </button>
        {sep}
        <button type="button" className={tb} onClick={() => viewerRef.current?.decreaseScale()} disabled={!hasDoc} aria-label="Verkleinern" title="Verkleinern (Strg+Mausrad)">
          <ZoomOut className="size-[18px]" />
        </button>
        <select
          value={ZOOMS.some(([v]) => v === scale.value) ? scale.value : 'custom'}
          onChange={(e) => viewerRef.current && (viewerRef.current.currentScaleValue = e.target.value)}
          disabled={!hasDoc}
          className="h-8 rounded-md bg-surface-2 px-2 text-sm ring-1 ring-line focus:outline-none focus:ring-2 focus:ring-accent"
          aria-label="Zoom"
        >
          {!ZOOMS.some(([v]) => v === scale.value) && <option value="custom">{scale.percent} %</option>}
          {ZOOMS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
        <button type="button" className={tb} onClick={() => viewerRef.current?.increaseScale()} disabled={!hasDoc} aria-label="Vergrößern" title="Vergrößern (Strg+Mausrad)">
          <ZoomIn className="size-[18px]" />
        </button>
        {sep}
        {modeBtn('none', 'Auswählen & Formulare ausfüllen', <MousePointer2 className="size-[18px]" />)}
        {modeBtn('text', 'Text hinzufügen', <Type className="size-[18px]" />)}
        {modeBtn('ink', 'Zeichnen / Stift', <Pencil className="size-[18px]" />)}
        {modeBtn('highlight', 'Markieren', <Highlighter className="size-[18px]" />)}
        <button type="button" className={tb} onClick={() => setDialog('signature')} disabled={!hasDoc} title="Unterschreiben" aria-label="Unterschreiben">
          <Signature className="size-[18px]" />
        </button>
        <button type="button" className={tb} onClick={() => void pickImage()} disabled={!hasDoc} title="Bild einfügen" aria-label="Bild einfügen">
          <ImagePlus className="size-[18px]" />
        </button>
        <button type="button" className={tb} onClick={() => void insertCover()} disabled={!hasDoc} title="Abdecken (weiße Fläche)" aria-label="Abdecken">
          <Square className="size-[18px]" />
        </button>
        <button type="button" className={tb} onClick={() => uiRef.current?.undo()} disabled={!hasDoc} title="Rückgängig (Strg+Z)" aria-label="Rückgängig">
          <Undo2 className="size-[18px]" />
        </button>
        <button type="button" className={tb} onClick={() => uiRef.current?.redo()} disabled={!hasDoc} title="Wiederholen (Strg+Y)" aria-label="Wiederholen">
          <Redo2 className="size-[18px]" />
        </button>
        {sep}
        <button
          type="button"
          className={`${tb} ${findOpen ? tbOn : ''}`}
          onClick={() => {
            setFindOpen((o) => !o)
            window.setTimeout(() => findInput.current?.focus(), 0)
          }}
          disabled={!hasDoc}
          title="Suchen (Strg+F)"
          aria-label="Suchen"
        >
          <Search className="size-[18px]" />
        </button>
        <button
          type="button"
          className={`flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-sm font-semibold text-fg-muted transition hover:bg-surface-3 hover:text-fg ${toolsMenu ? 'bg-surface-3 text-fg' : ''}`}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            setToolsMenu(toolsMenu ? null : { x: r.right, y: r.bottom + 6 })
          }}
          aria-haspopup="menu"
          aria-expanded={!!toolsMenu}
        >
          <Wrench className="size-[18px]" /> Werkzeuge <ChevronDown className="size-3.5" />
        </button>
        {dirty && <span className="ml-2 shrink-0 rounded-full bg-accent/15 px-2 py-0.5 text-xs font-semibold text-accent">Nicht gespeichert</span>}
      </div>

      {/* ---------------- Optionen des aktiven Werkzeugs / Suche */}
      {(mode !== 'none' || findOpen) && hasDoc && (
        <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-line bg-surface-1/80 px-3 py-2 text-sm backdrop-blur">
          {mode === 'text' && (
            <>
              <span className="text-fg-muted">Klick auf die Seite, dann tippen.</span>
              {swatches(COLORS, textColor, setTextColor)}
              <label className="flex items-center gap-2">
                Größe
                <select value={textSize} onChange={(e) => setTextSize(Number(e.target.value))} className="h-8 rounded-md bg-surface-2 px-2 ring-1 ring-line">
                  {[8, 10, 12, 14, 16, 20, 24, 32, 48].map((s) => (
                    <option key={s} value={s}>
                      {s} pt
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          {mode === 'ink' && (
            <>
              <span className="text-fg-muted">Mit gedrückter Maustaste zeichnen.</span>
              {swatches(COLORS, inkColor, setInkColor)}
              <label className="flex items-center gap-2">
                Stärke
                <input type="range" min={1} max={20} value={inkWidth} onChange={(e) => setInkWidth(Number(e.target.value))} className="w-28 accent-[var(--color-accent)]" />
              </label>
            </>
          )}
          {mode === 'highlight' && (
            <>
              <span className="text-fg-muted">Text mit der Maus überstreichen.</span>
              {swatches(HL_COLORS, hlColor, setHlColor)}
            </>
          )}
          {mode !== 'none' && (
            <button type="button" onClick={() => uiRef.current?.delete()} className="ml-auto flex h-8 items-center gap-1.5 rounded-md px-2.5 text-fg-muted hover:bg-surface-3 hover:text-danger">
              <Trash2 className="size-4" /> Auswahl löschen
            </button>
          )}
          {findOpen && (
            <form
              className={`flex items-center gap-1.5 ${mode !== 'none' ? 'w-full' : ''}`}
              onSubmit={(e) => {
                e.preventDefault()
                find(true)
              }}
            >
              <input
                ref={findInput}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setFindOpen(false)
                  if (e.key === 'Enter' && e.shiftKey) {
                    e.preventDefault()
                    find(true, true)
                  }
                }}
                placeholder="Im Dokument suchen"
                className="h-8 w-56 rounded-md bg-surface-2 px-2.5 text-sm ring-1 ring-line focus:outline-none focus:ring-2 focus:ring-accent"
                aria-label="Im Dokument suchen"
              />
              <button type="button" className={tb} onClick={() => find(true, true)} aria-label="Vorheriger Treffer">
                <ChevronUp className="size-4" />
              </button>
              <button type="submit" className={tb} aria-label="Nächster Treffer">
                <ChevronDown className="size-4" />
              </button>
              <span className="text-xs tabular-nums text-fg-muted">{query && matches ? (matches.total ? `${matches.current} von ${matches.total}` : 'Keine Treffer') : ''}</span>
            </form>
          )}
        </div>
      )}

      <div className="relative flex min-h-0 flex-1">
        {/* ---------------- Seitenleiste */}
        {hasDoc && sidebar && (
          <aside className="flex w-44 shrink-0 flex-col border-r border-line bg-surface-1 md:w-48">
            <div className="flex items-center gap-1 border-b border-line px-2 py-1.5 text-xs text-fg-muted">
              <span className="flex-1 truncate">{selected.size ? `${selected.size} ausgewählt` : 'Seiten'}</span>
              {selected.size > 0 && (
                <>
                  <button type="button" className="grid size-7 place-items-center rounded-md hover:bg-surface-3 hover:text-fg" onClick={() => void rotate(targetPages(), 90)} title="Auswahl drehen" aria-label="Ausgewählte Seiten drehen">
                    <RotateCw className="size-3.5" />
                  </button>
                  <button type="button" className="grid size-7 place-items-center rounded-md hover:bg-surface-3 hover:text-fg" onClick={() => setDialog('split')} title="Auswahl als neue PDF" aria-label="Ausgewählte Seiten extrahieren">
                    <Scissors className="size-3.5" />
                  </button>
                  <button type="button" className="grid size-7 place-items-center rounded-md hover:bg-surface-3 hover:text-danger" onClick={() => void removePages(targetPages())} title="Auswahl löschen" aria-label="Ausgewählte Seiten löschen">
                    <Trash2 className="size-3.5" />
                  </button>
                  <button type="button" className="h-7 rounded-md px-1.5 hover:bg-surface-3 hover:text-fg" onClick={() => setSelected(new Set())}>
                    Keine
                  </button>
                </>
              )}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              <PdfThumbs
                pdf={pdf!}
                version={version}
                current={page}
                selected={selected}
                onGo={(n) => viewerRef.current && (viewerRef.current.currentPageNumber = n)}
                onToggle={(i, range) =>
                  setSelected((prev) => {
                    const next = new Set(prev)
                    if (range && lastToggled.current !== null) {
                      const [a, b] = [Math.min(lastToggled.current, i), Math.max(lastToggled.current, i)]
                      for (let k = a; k <= b; k++) next.add(k)
                    } else if (next.has(i)) next.delete(i)
                    else next.add(i)
                    lastToggled.current = i
                    return next
                  })
                }
                onMove={(from, to) => void movePage(from, to)}
                onRotate={(i, d) => void rotate([i], d)}
                onDelete={(i) => void removePages([i])}
              />
            </div>
          </aside>
        )}

        {/* ---------------- Dokument */}
        <div
          className="relative min-w-0 flex-1"
          onDragOver={(e) => {
            if ([...e.dataTransfer.items].some((i) => i.kind === 'file')) {
              e.preventDefault()
              setDragOver(true)
            }
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => void onDrop(e)}
        >
          <div ref={containerRef} className="pdf-container absolute inset-0 overflow-auto bg-surface-0" tabIndex={0}>
            <div className="pdfViewer" />
          </div>

          {!doc && !busy && (
            <div className="absolute inset-0 grid place-items-center overflow-y-auto p-6">
              <div className="w-full max-w-2xl text-center">
                <div className="mx-auto mb-4 grid size-16 place-items-center rounded-2xl bg-accent/15 text-accent">
                  <FileText className="size-8" />
                </div>
                <h1 className="text-2xl font-black md:text-3xl">PDF-Werkzeug</h1>
                <p className="mx-auto mt-2 max-w-md text-fg-muted">Lesen, ausfüllen, unterschreiben, kommentieren und Seiten bearbeiten – alles lokal auf deinem PC.</p>
                <button type="button" onClick={() => void openFile()} className="mt-6 inline-flex h-12 items-center gap-2 rounded-full bg-accent px-6 font-bold text-surface-0 shadow-lg shadow-accent/30 transition hover:bg-accent-strong active:scale-95">
                  <FolderOpen className="size-5" /> PDF öffnen
                </button>
                <p className="mt-2 text-xs text-fg-subtle">oder eine PDF hierher ziehen</p>
                <div className="mt-8 grid grid-cols-1 gap-3 text-left sm:grid-cols-3">
                  {[
                    { icon: <Combine className="size-5" />, title: 'Zusammenfügen', text: 'Mehrere PDFs zu einer', action: () => setDialog('merge') },
                    { icon: <FileImage className="size-5" />, title: 'Bilder → PDF', text: 'Fotos & Scans umwandeln', action: () => void fromImages() },
                    { icon: <FilePlus2 className="size-5" />, title: 'Leere PDF', text: 'Neu anfangen', action: () => void newBlank() }
                  ].map((c) => (
                    <button key={c.title} type="button" onClick={c.action} className="flex gap-3 rounded-2xl bg-surface-1 p-4 ring-1 ring-line transition hover:-translate-y-0.5 hover:ring-accent/60">
                      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent/15 text-accent">{c.icon}</span>
                      <span>
                        <span className="block font-semibold">{c.title}</span>
                        <span className="block text-sm text-fg-muted">{c.text}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {password && (
            <div className="absolute inset-0 z-30 grid place-items-center bg-surface-0/80 p-4 backdrop-blur">
              <form
                className="w-full max-w-sm rounded-2xl bg-surface-2/95 p-5 shadow-2xl ring-1 ring-line"
                onSubmit={(e) => {
                  e.preventDefault()
                  password.submit(pwInput)
                  setPwInput('')
                }}
              >
                <div className="mb-3 flex items-center gap-3">
                  <span className="grid size-10 place-items-center rounded-xl bg-accent/15 text-accent">
                    <Lock className="size-5" />
                  </span>
                  <h2 className="font-bold">Diese PDF ist mit einem Passwort geschützt</h2>
                </div>
                <input
                  type="password"
                  autoFocus
                  value={pwInput}
                  onChange={(e) => setPwInput(e.target.value)}
                  autoComplete="off"
                  className="h-11 w-full rounded-lg bg-surface-1 px-3 text-base ring-1 ring-line focus:outline-none focus:ring-2 focus:ring-accent"
                  aria-label="PDF-Passwort"
                />
                {password.retry && <p className="mt-2 text-sm text-danger">Falsches Passwort.</p>}
                <div className="mt-4 flex justify-end gap-2">
                  <button
                    type="button"
                    className="h-10 rounded-lg bg-surface-3 px-4 text-sm font-semibold hover:bg-surface-4"
                    onClick={() => {
                      setPassword(null)
                      setDoc(null)
                    }}
                  >
                    Abbrechen
                  </button>
                  <button type="submit" className="h-10 rounded-lg bg-accent px-4 text-sm font-bold text-surface-0 hover:bg-accent-strong">
                    Öffnen
                  </button>
                </div>
              </form>
            </div>
          )}

          {dragOver && (
            <div className="pointer-events-none absolute inset-3 z-20 grid place-items-center rounded-2xl border-2 border-dashed border-accent bg-accent/10 text-lg font-bold text-accent">
              {pdf ? 'PDF öffnen oder Bild einfügen' : 'PDF hier ablegen'}
            </div>
          )}

          {(busy || error || toast) && (
            <div className="pointer-events-none absolute inset-x-0 bottom-4 z-30 flex justify-center px-4">
              <div
                role={error ? 'alert' : 'status'}
                className={`pointer-events-auto flex max-w-lg items-center gap-3 rounded-xl px-4 py-2.5 text-sm shadow-2xl ring-1 backdrop-blur-xl ${error ? 'bg-danger/15 text-danger ring-danger/40' : 'bg-surface-2/95 ring-line'}`}
              >
                {busy && <Loader2 className="size-4 shrink-0 animate-spin text-accent" />}
                <span>{busy || error || toast}</span>
                {error && (
                  <button type="button" onClick={() => setError('')} className="ml-1 rounded-md px-2 py-1 text-xs font-semibold hover:bg-danger/20">
                    OK
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ---------------- Werkzeug-Menü */}
      <Popover open={!!toolsMenu} onClose={() => setToolsMenu(null)} x={toolsMenu?.x ?? 0} y={toolsMenu?.y ?? 0} align="right" label="PDF-Werkzeuge">
        <div className="w-72 p-1.5">
          {toolItem(<Combine className="size-4" />, 'PDFs zusammenfügen …', () => setDialog('merge'))}
          {toolItem(<Scissors className="size-4" />, 'Seiten extrahieren / trennen …', () => setDialog('split'), !hasDoc)}
          {toolItem(<Minimize2 className="size-4" />, `Komprimieren …${doc ? ` (${formatBytes(doc.bytes.byteLength)})` : ''}`, () => setDialog('compress'), !hasDoc)}
          <div className="my-1 h-px bg-line" />
          {toolItem(<RotateCw className="size-4" />, selected.size ? `${selected.size} Seiten drehen` : 'Seite drehen', () => void rotate(targetPages(), 90), !hasDoc)}
          {toolItem(<FilePlus2 className="size-4" />, 'Leere Seite danach einfügen', () => void transform('Seite wird eingefügt …', (b) => insertBlankPage(b, page - 1)), !hasDoc)}
          {toolItem(<Trash2 className="size-4" />, selected.size ? `${selected.size} Seiten löschen` : 'Seite löschen', () => void removePages(targetPages()), !hasDoc)}
          <div className="my-1 h-px bg-line" />
          {toolItem(<FileImage className="size-4" />, 'Bilder in PDF umwandeln …', () => void fromImages())}
          {toolItem(<PenLine className="size-4" />, 'Neue leere PDF', () => void newBlank())}
        </div>
      </Popover>

      {/* ---------------- Dialoge */}
      {dialog === 'signature' && (
        <SignatureDialog
          onClose={() => setDialog(null)}
          onUse={(png) => {
            setDialog(null)
            void dataUrlToFile(png, 'unterschrift.png').then((f) => insertImage(f, 170))
          }}
        />
      )}
      {dialog === 'merge' && <MergeDialog initial={doc ? [{ key: 'current', name: doc.name, file: null }] : []} onClose={() => setDialog(null)} onMerge={doMerge} />}
      {dialog === 'split' && pdf && (
        <SplitDialog
          pageCount={pdf.numPages}
          preset={selected.size ? [...selected].sort((a, b) => a - b).map((i) => i + 1).join(', ') : ''}
          onClose={() => setDialog(null)}
          onSplit={doSplit}
        />
      )}
      {dialog === 'compress' && doc && <CompressDialog size={doc.bytes.byteLength} onClose={() => setDialog(null)} onCompress={doCompress} />}
    </div>
  )
}
