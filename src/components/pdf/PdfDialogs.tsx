import { useEffect, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, FilePlus2, Loader2, X } from 'lucide-react'
import type { PdfFile } from '@shared/types'
import { formatBytes, parseRanges, type CompressLevel } from '@/lib/pdf'

/** Gemeinsamer Rahmen für die PDF-Dialoge (zentriert, Esc schließt). */
export function Dialog({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-black/50 p-4 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-2xl bg-surface-2/95 p-5 text-fg shadow-2xl ring-1 ring-line backdrop-blur-xl md:max-w-lg md:p-6">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-lg font-bold">{title}</h2>
          <button type="button" onClick={onClose} className="grid size-9 place-items-center rounded-lg text-fg-muted hover:bg-surface-3 hover:text-fg" aria-label="Schließen">
            <X className="size-5" />
          </button>
        </div>
        {children}
        <div className="mt-5 flex flex-wrap justify-end gap-2">{footer}</div>
      </div>
    </div>
  )
}

export const btnPrimary = 'h-10 rounded-lg bg-accent px-4 text-sm font-bold text-surface-0 transition hover:bg-accent-strong disabled:opacity-50'
export const btnSecondary = 'h-10 rounded-lg bg-surface-3 px-4 text-sm font-semibold transition hover:bg-surface-4 disabled:opacity-50'

function Radio({ name, checked, onChange, title, children }: { name: string; checked: boolean; onChange: () => void; title: string; children?: ReactNode }) {
  return (
    <label className={`flex cursor-pointer gap-3 rounded-xl p-3 ring-1 transition ${checked ? 'bg-accent/10 ring-accent' : 'ring-line hover:bg-surface-3'}`}>
      <input type="radio" name={name} checked={checked} onChange={onChange} className="mt-0.5 size-4 accent-[var(--color-accent)]" />
      <span>
        <span className="block text-sm font-semibold">{title}</span>
        {children && <span className="block text-xs text-fg-muted">{children}</span>}
      </span>
    </label>
  )
}

// ---------------------------------------------------------------- Zusammenfügen

export interface MergeItem {
  key: string
  name: string
  /** null = das aktuell geöffnete Dokument */
  file: PdfFile | null
}

export function MergeDialog({ initial, onClose, onMerge }: { initial: MergeItem[]; onClose: () => void; onMerge: (items: MergeItem[]) => Promise<void> }) {
  const [items, setItems] = useState(initial)
  const [busy, setBusy] = useState(false)
  const add = async (): Promise<void> => {
    const files = await window.browser.pdf.pick(true)
    setItems((prev) => [...prev, ...files.map((f) => ({ key: `${f.path}-${Math.random()}`, name: f.name, file: f }))])
  }
  useEffect(() => {
    if (!initial.some((i) => i.file)) void add()
  }, [])
  const move = (i: number, d: -1 | 1): void =>
    setItems((prev) => {
      const next = [...prev]
      const [it] = next.splice(i, 1)
      next.splice(i + d, 0, it)
      return next
    })
  return (
    <Dialog
      title="PDFs zusammenfügen"
      onClose={onClose}
      footer={
        <>
          <button type="button" className={btnSecondary} onClick={onClose}>
            Abbrechen
          </button>
          <button
            type="button"
            className={btnPrimary}
            disabled={items.length < 2 || busy}
            onClick={() => {
              setBusy(true)
              void onMerge(items).finally(() => setBusy(false))
            }}
          >
            {busy ? <Loader2 className="inline size-4 animate-spin" /> : `${items.length} Dateien zusammenfügen`}
          </button>
        </>
      }
    >
      <p className="mb-3 text-sm text-fg-muted">Reihenfolge mit den Pfeilen ändern. Das Ergebnis öffnet sich hier zum Prüfen – gespeichert wird erst mit „Speichern“.</p>
      <ol className="space-y-1.5">
        {items.map((it, i) => (
          <li key={it.key} className="flex items-center gap-2 rounded-lg bg-surface-1 px-3 py-2 ring-1 ring-line">
            <span className="w-5 text-right text-xs tabular-nums text-fg-subtle">{i + 1}.</span>
            <span className="min-w-0 flex-1 truncate text-sm" title={it.file?.path}>
              {it.name}
              {!it.file && <span className="ml-1.5 text-xs text-accent">(geöffnet)</span>}
            </span>
            <button type="button" disabled={i === 0} onClick={() => move(i, -1)} className="grid size-8 place-items-center rounded-md text-fg-muted hover:bg-surface-3 disabled:opacity-30" aria-label="Nach oben">
              <ArrowUp className="size-4" />
            </button>
            <button type="button" disabled={i === items.length - 1} onClick={() => move(i, 1)} className="grid size-8 place-items-center rounded-md text-fg-muted hover:bg-surface-3 disabled:opacity-30" aria-label="Nach unten">
              <ArrowDown className="size-4" />
            </button>
            <button type="button" onClick={() => setItems((p) => p.filter((x) => x.key !== it.key))} className="grid size-8 place-items-center rounded-md text-fg-muted hover:bg-surface-3 hover:text-danger" aria-label={`${it.name} entfernen`}>
              <X className="size-4" />
            </button>
          </li>
        ))}
      </ol>
      <button type="button" onClick={() => void add()} className={`${btnSecondary} mt-3 flex items-center gap-2`}>
        <FilePlus2 className="size-4" /> PDFs hinzufügen
      </button>
    </Dialog>
  )
}

// ---------------------------------------------------------------- Trennen / Seiten extrahieren

export type SplitMode = 'ranges-one' | 'ranges-each' | 'every'

export function SplitDialog({
  pageCount,
  preset,
  onClose,
  onSplit
}: {
  pageCount: number
  preset: string
  onClose: () => void
  onSplit: (mode: SplitMode, groups: number[][]) => Promise<void>
}) {
  const [mode, setMode] = useState<SplitMode>(preset ? 'ranges-one' : 'ranges-each')
  const [ranges, setRanges] = useState(preset || `1-${Math.max(1, Math.ceil(pageCount / 2))}, ${Math.min(pageCount, Math.ceil(pageCount / 2) + 1)}-${pageCount}`)
  const [busy, setBusy] = useState(false)
  const groups: number[][] | null =
    mode === 'every'
      ? Array.from({ length: pageCount }, (_, i) => [i])
      : mode === 'ranges-one'
        ? (() => {
            const r = parseRanges(ranges, pageCount)
            return r ? [r] : null
          })()
        : (() => {
            const parts = ranges.split(/[,;]+/).map((p) => parseRanges(p, pageCount))
            return parts.every(Boolean) && parts.length ? (parts as number[][]) : null
          })()
  return (
    <Dialog
      title="Seiten extrahieren / PDF trennen"
      onClose={onClose}
      footer={
        <>
          <button type="button" className={btnSecondary} onClick={onClose}>
            Abbrechen
          </button>
          <button
            type="button"
            className={btnPrimary}
            disabled={!groups || busy}
            onClick={() => {
              setBusy(true)
              void onSplit(mode, groups!).finally(() => setBusy(false))
            }}
          >
            {busy ? <Loader2 className="inline size-4 animate-spin" /> : groups && groups.length > 1 ? `${groups.length} Dateien speichern` : 'Als neue PDF speichern'}
          </button>
        </>
      }
    >
      <div className="space-y-2">
        <Radio name="split" checked={mode === 'ranges-each'} onChange={() => setMode('ranges-each')} title="Jeder Bereich als eigene Datei">
          z. B. „1-3, 4-10“ → zwei Dateien
        </Radio>
        <Radio name="split" checked={mode === 'ranges-one'} onChange={() => setMode('ranges-one')} title="Gewählte Seiten in eine Datei">
          z. B. „1, 3, 5-7“ → eine Datei mit diesen Seiten
        </Radio>
        <Radio name="split" checked={mode === 'every'} onChange={() => setMode('every')} title={`Jede Seite einzeln (${pageCount} Dateien)`} />
      </div>
      {mode !== 'every' && (
        <label className="mt-4 block text-sm">
          Seiten (von 1 bis {pageCount})
          <input
            value={ranges}
            onChange={(e) => setRanges(e.target.value)}
            className={`mt-1 h-11 w-full rounded-lg bg-surface-1 px-3 text-base ring-1 focus:outline-none focus:ring-2 focus:ring-accent ${groups ? 'ring-line' : 'ring-danger'}`}
            placeholder="z. B. 1-3, 5, 8-"
          />
          {!groups && <span className="mt-1 block text-xs text-danger">Ungültige Seitenangabe.</span>}
        </label>
      )}
    </Dialog>
  )
}

// ---------------------------------------------------------------- Komprimieren

export function CompressDialog({
  size,
  onClose,
  onCompress
}: {
  size: number
  onClose: () => void
  onCompress: (level: CompressLevel, progress: (done: number, total: number) => void) => Promise<number | null>
}) {
  const [level, setLevel] = useState<CompressLevel>('lossless')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const [result, setResult] = useState<number | null>(null)
  return (
    <Dialog
      title="PDF komprimieren"
      onClose={onClose}
      footer={
        result !== null ? (
          <button type="button" className={btnPrimary} onClick={onClose}>
            Fertig
          </button>
        ) : (
          <>
            <button type="button" className={btnSecondary} onClick={onClose}>
              Abbrechen
            </button>
            <button
              type="button"
              className={btnPrimary}
              disabled={busy}
              onClick={() => {
                setBusy(true)
                void onCompress(level, (d, t) => setProgress(`Seite ${d} von ${t} …`))
                  .then((r) => setResult(r))
                  .finally(() => setBusy(false))
              }}
            >
              {busy ? (
                <span className="flex items-center gap-2">
                  <Loader2 className="size-4 animate-spin" /> {progress || 'Wird komprimiert …'}
                </span>
              ) : (
                'Komprimieren'
              )}
            </button>
          </>
        )
      }
    >
      {result !== null ? (
        <p className="text-sm">
          {formatBytes(size)} → <strong>{formatBytes(result)}</strong>
          {result < size ? ` (−${Math.round((1 - result / size) * 100)} %)` : ''}
          <span className="mt-2 block text-fg-muted">
            {result < size
              ? 'Das Ergebnis ist geöffnet. Mit „Speichern unter“ als neue Datei sichern.'
              : 'Das wäre nicht kleiner geworden – deine Datei bleibt unverändert. Bei Text-PDFs hilft meist nur „Verlustfrei“, Scans werden mit „Mittel“ oder „Stark“ deutlich kleiner.'}
          </span>
        </p>
      ) : (
        <div className="space-y-2">
          <p className="mb-1 text-sm text-fg-muted">Aktuelle Größe: {formatBytes(size)}</p>
          <Radio name="compress" checked={level === 'lossless'} onChange={() => setLevel('lossless')} title="Verlustfrei">
            Räumt die Datei auf. Text, Formulare und Qualität bleiben unverändert.
          </Radio>
          <Radio name="compress" checked={level === 'medium'} onChange={() => setLevel('medium')} title="Mittel (150 dpi)">
            Seiten werden als Bild gespeichert – gut für Scans. Text ist danach nicht mehr markierbar.
          </Radio>
          <Radio name="compress" checked={level === 'strong'} onChange={() => setLevel('strong')} title="Stark (100 dpi)">
            Am kleinsten, etwas unschärfer. Ideal zum Verschicken per Mail.
          </Radio>
        </div>
      )}
    </Dialog>
  )
}
