import { memo, useEffect, useRef, useState } from 'react'
import { RotateCcw, RotateCw, Trash2 } from 'lucide-react'
import type { PdfJsDoc } from '@/lib/pdf'

/**
 * Seitenleiste mit Vorschaubildern.
 * - Klick springt zur Seite, Häkchen wählt Seiten für Werkzeuge aus.
 * - Ziehen und Ablegen ändert die Reihenfolge.
 * - Vorschaubilder werden erst gezeichnet, wenn sie sichtbar sind.
 */

interface Props {
  pdf: PdfJsDoc
  /** ändert sich bei jedem neu geladenen Dokument → Vorschauen neu zeichnen */
  version: number
  current: number
  selected: Set<number>
  onGo: (pageNumber: number) => void
  onToggle: (index: number, range: boolean) => void
  onMove: (from: number, to: number) => void
  onRotate: (index: number, delta: 90 | -90) => void
  onDelete: (index: number) => void
}

const Thumb = memo(function Thumb({ pdf, n, version }: { pdf: PdfJsDoc; n: number; version: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [ratio, setRatio] = useState(1.414)
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    let cancelled = false
    let task: { cancel: () => void; promise: Promise<void> } | null = null
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return
        io.disconnect()
        void pdf.getPage(n).then((page) => {
          if (cancelled) return
          const base = page.getViewport({ scale: 1 })
          setRatio(base.height / base.width)
          const scale = (130 * (window.devicePixelRatio || 1)) / base.width
          const viewport = page.getViewport({ scale })
          canvas.width = Math.round(viewport.width)
          canvas.height = Math.round(viewport.height)
          const ctx = canvas.getContext('2d')!
          ctx.fillStyle = '#fff'
          ctx.fillRect(0, 0, canvas.width, canvas.height)
          task = page.render({ canvas, canvasContext: ctx, viewport })
          task.promise.catch(() => undefined)
        })
      },
      { rootMargin: '300px' }
    )
    io.observe(canvas)
    return () => {
      cancelled = true
      io.disconnect()
      task?.cancel()
    }
  }, [pdf, n, version])
  return <canvas ref={ref} className="block w-full rounded bg-white shadow" style={{ aspectRatio: `1 / ${ratio}` }} />
})

export function PdfThumbs({ pdf, version, current, selected, onGo, onToggle, onMove, onRotate, onDelete }: Props) {
  const [dragFrom, setDragFrom] = useState<number | null>(null)
  const [dropAt, setDropAt] = useState<number | null>(null)
  const list = useRef<HTMLOListElement>(null)

  // aktuelle Seite in der Leiste sichtbar halten
  useEffect(() => {
    list.current?.querySelector(`[data-page="${current}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [current])

  const btn = 'grid size-7 place-items-center rounded-md bg-surface-1/90 text-fg-muted shadow hover:text-fg'
  return (
    <ol ref={list} className="space-y-3 p-3" aria-label="Seiten">
      {Array.from({ length: pdf.numPages }, (_, i) => {
        const n = i + 1
        const isSel = selected.has(i)
        return (
          <li
            key={`${version}-${n}`}
            data-page={n}
            draggable
            onDragStart={(e) => {
              setDragFrom(i)
              e.dataTransfer.effectAllowed = 'move'
            }}
            onDragOver={(e) => {
              if (dragFrom === null) return
              e.preventDefault()
              const r = e.currentTarget.getBoundingClientRect()
              setDropAt(e.clientY < r.top + r.height / 2 ? i : i + 1)
            }}
            onDrop={(e) => {
              e.preventDefault()
              if (dragFrom !== null && dropAt !== null && dropAt !== dragFrom && dropAt !== dragFrom + 1) onMove(dragFrom, dropAt > dragFrom ? dropAt - 1 : dropAt)
              setDragFrom(null)
              setDropAt(null)
            }}
            onDragEnd={() => {
              setDragFrom(null)
              setDropAt(null)
            }}
            className={`group relative rounded-lg p-1.5 transition ${n === current ? 'bg-accent/20 ring-2 ring-accent' : isSel ? 'bg-surface-3 ring-1 ring-accent/60' : 'hover:bg-surface-3'} ${dragFrom === i ? 'opacity-40' : ''}`}
          >
            {dropAt === i && dragFrom !== null && <div className="absolute -top-2 inset-x-1 h-1 rounded bg-accent" />}
            {dropAt === i + 1 && dragFrom !== null && i === pdf.numPages - 1 && <div className="absolute -bottom-2 inset-x-1 h-1 rounded bg-accent" />}
            <button type="button" onClick={() => onGo(n)} className="block w-full" aria-label={`Seite ${n}`} aria-current={n === current ? 'page' : undefined}>
              <Thumb pdf={pdf} n={n} version={version} />
            </button>
            <div className="mt-1 flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={isSel}
                onChange={() => undefined}
                onClick={(e) => onToggle(i, e.shiftKey)}
                className="size-4 accent-[var(--color-accent)]"
                aria-label={`Seite ${n} auswählen`}
              />
              <span className="text-xs tabular-nums text-fg-muted">{n}</span>
            </div>
            <div className="absolute right-2.5 top-2.5 flex flex-col gap-1 opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100">
              <button type="button" className={btn} onClick={() => onRotate(i, -90)} aria-label={`Seite ${n} nach links drehen`} title="Nach links drehen">
                <RotateCcw className="size-3.5" />
              </button>
              <button type="button" className={btn} onClick={() => onRotate(i, 90)} aria-label={`Seite ${n} nach rechts drehen`} title="Nach rechts drehen">
                <RotateCw className="size-3.5" />
              </button>
              <button type="button" className={`${btn} hover:!text-danger`} onClick={() => onDelete(i)} aria-label={`Seite ${n} löschen`} title="Seite löschen" disabled={pdf.numPages < 2}>
                <Trash2 className="size-3.5" />
              </button>
            </div>
          </li>
        )
      })}
    </ol>
  )
}
