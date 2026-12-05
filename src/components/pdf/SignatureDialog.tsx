import { useEffect, useRef, useState } from 'react'
import { Eraser, PenLine, Trash2, Type, X } from 'lucide-react'
import type { PdfSignature } from '@shared/types'

/**
 * Unterschrift erstellen: mit Maus/Stift zeichnen oder Namen tippen (Schreibschrift).
 * Ergebnis ist ein zugeschnittenes PNG mit transparentem Hintergrund.
 * Auf Wunsch wird sie verschlüsselt gemerkt (nur auf diesem PC).
 */

interface Props {
  onClose: () => void
  onUse: (dataUrl: string) => void
}

const INK = ['#111827', '#1d4ed8', '#b91c1c']
/** Schreibschriften, die Windows mitbringt – keine externen Schriften */
const SCRIPT_FONTS = ["'Segoe Script'", "'Ink Free'", "'Lucida Handwriting'", "'Brush Script MT'"]

/** Transparente Ränder abschneiden und als PNG zurückgeben (null = leer). */
function trimCanvas(src: HTMLCanvasElement): string | null {
  const ctx = src.getContext('2d')!
  const { width, height } = src
  const data = ctx.getImageData(0, 0, width, height).data
  let top = height, left = width, right = -1, bottom = -1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > 8) {
        if (x < left) left = x
        if (x > right) right = x
        if (y < top) top = y
        if (y > bottom) bottom = y
      }
    }
  }
  if (right < 0) return null
  const pad = 6
  left = Math.max(0, left - pad)
  top = Math.max(0, top - pad)
  right = Math.min(width - 1, right + pad)
  bottom = Math.min(height - 1, bottom + pad)
  const out = document.createElement('canvas')
  out.width = right - left + 1
  out.height = bottom - top + 1
  out.getContext('2d')!.drawImage(src, left, top, out.width, out.height, 0, 0, out.width, out.height)
  return out.toDataURL('image/png')
}

export function SignatureDialog({ onClose, onUse }: Props) {
  const [tab, setTab] = useState<'draw' | 'type' | 'saved'>('draw')
  const [color, setColor] = useState(INK[0])
  const [text, setText] = useState('')
  const [font, setFont] = useState(SCRIPT_FONTS[0])
  const [remember, setRemember] = useState(true)
  const [saved, setSaved] = useState<PdfSignature[]>([])
  const [hasInk, setHasInk] = useState(false)
  const [error, setError] = useState('')
  const canvas = useRef<HTMLCanvasElement>(null)
  const drawing = useRef<{ x: number; y: number } | null>(null)
  const api = window.browser.pdf.signatures

  useEffect(() => {
    void api.list().then((list) => {
      setSaved(list)
      if (list.length) setTab('saved')
    })
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  // Zeichenfläche in Gerätepixeln (scharf auf hohen DPI)
  useEffect(() => {
    if (tab !== 'draw') return
    const c = canvas.current
    if (!c) return
    const dpr = window.devicePixelRatio || 1
    const rect = c.getBoundingClientRect()
    c.width = Math.round(rect.width * dpr)
    c.height = Math.round(rect.height * dpr)
    const ctx = c.getContext('2d')!
    ctx.scale(dpr, dpr)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    setHasInk(false)
  }, [tab])

  const point = (e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } => {
    const r = e.currentTarget.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  const onDown = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    e.currentTarget.setPointerCapture(e.pointerId)
    drawing.current = point(e)
  }
  const onMove = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    if (!drawing.current) return
    const ctx = e.currentTarget.getContext('2d')!
    const p = point(e)
    ctx.strokeStyle = color
    // Stiftdruck (Grafiktablett) beeinflusst die Strichstärke
    ctx.lineWidth = e.pointerType === 'pen' ? 1.2 + e.pressure * 3.5 : 2.6
    ctx.beginPath()
    ctx.moveTo(drawing.current.x, drawing.current.y)
    ctx.lineTo(p.x, p.y)
    ctx.stroke()
    drawing.current = p
    setHasInk(true)
  }
  const onUp = (): void => {
    drawing.current = null
  }
  const clear = (): void => {
    const c = canvas.current
    if (!c) return
    c.getContext('2d')!.clearRect(0, 0, c.width, c.height)
    setHasInk(false)
  }

  const typedPng = (): string | null => {
    const value = text.trim()
    if (!value) return null
    const c = document.createElement('canvas')
    const size = 96
    const ctx = c.getContext('2d')!
    ctx.font = `${size}px ${font}`
    c.width = Math.ceil(ctx.measureText(value).width + size)
    c.height = Math.ceil(size * 1.8)
    ctx.font = `${size}px ${font}`
    ctx.fillStyle = color
    ctx.textBaseline = 'middle'
    ctx.fillText(value, size / 2, c.height / 2)
    return trimCanvas(c)
  }

  const use = async (): Promise<void> => {
    setError('')
    const png = tab === 'draw' ? (canvas.current ? trimCanvas(canvas.current) : null) : typedPng()
    if (!png) return setError(tab === 'draw' ? 'Bitte zuerst unterschreiben.' : 'Bitte deinen Namen eingeben.')
    if (remember) {
      try {
        await api.save(tab === 'type' ? text.trim() : `Unterschrift ${saved.length + 1}`, png)
      } catch (err) {
        setError((err as Error).message)
      }
    }
    onUse(png)
  }

  const tabBtn = (id: typeof tab, label: string, icon: React.ReactNode, disabled = false) => (
    <button
      type="button"
      role="tab"
      aria-selected={tab === id}
      disabled={disabled}
      onClick={() => setTab(id)}
      className={`flex h-10 flex-1 items-center justify-center gap-2 rounded-lg text-sm font-semibold transition disabled:opacity-40 ${tab === id ? 'bg-surface-4 text-fg' : 'text-fg-muted hover:bg-surface-3'}`}
    >
      {icon}
      {label}
    </button>
  )

  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-black/50 p-4 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="sig-title" className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl bg-surface-2/95 p-5 text-fg shadow-2xl ring-1 ring-line backdrop-blur-xl md:p-6">
        <div className="mb-4 flex items-center justify-between">
          <h2 id="sig-title" className="text-lg font-bold">
            Unterschrift einfügen
          </h2>
          <button type="button" onClick={onClose} className="grid size-9 place-items-center rounded-lg text-fg-muted hover:bg-surface-3 hover:text-fg" aria-label="Schließen">
            <X className="size-5" />
          </button>
        </div>

        <div role="tablist" className="mb-4 flex gap-1 rounded-xl bg-surface-1 p-1">
          {tabBtn('draw', 'Zeichnen', <PenLine className="size-4" />)}
          {tabBtn('type', 'Tippen', <Type className="size-4" />)}
          {tabBtn('saved', `Gespeichert${saved.length ? ` (${saved.length})` : ''}`, <span className="text-base leading-none">✍</span>, !saved.length)}
        </div>

        {tab === 'saved' ? (
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {saved.map((s) => (
              <li key={s.id} className="group relative">
                <button type="button" onClick={() => onUse(s.dataUrl)} className="grid h-24 w-full place-items-center rounded-xl bg-white p-2 ring-1 ring-line transition hover:ring-2 hover:ring-accent" title={`„${s.name}“ einfügen`}>
                  <img src={s.dataUrl} alt={s.name} className="max-h-full max-w-full object-contain" />
                </button>
                <button
                  type="button"
                  onClick={() => void api.remove(s.id).then(setSaved)}
                  className="absolute right-1.5 top-1.5 grid size-8 place-items-center rounded-lg bg-surface-2/90 text-fg-muted opacity-0 transition group-hover:opacity-100 hover:text-danger focus-visible:opacity-100"
                  aria-label={`Unterschrift „${s.name}“ löschen`}
                >
                  <Trash2 className="size-4" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <>
            {tab === 'draw' ? (
              <div className="relative">
                <canvas
                  ref={canvas}
                  onPointerDown={onDown}
                  onPointerMove={onMove}
                  onPointerUp={onUp}
                  onPointerCancel={onUp}
                  className="h-44 w-full cursor-crosshair touch-none rounded-xl bg-white ring-1 ring-line"
                  aria-label="Hier unterschreiben"
                />
                {!hasInk && <span className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-slate-400">Hier mit Maus oder Stift unterschreiben</span>}
                <div className="pointer-events-none absolute inset-x-6 bottom-10 border-b border-dashed border-slate-300" />
                <button type="button" onClick={clear} className="absolute right-2 top-2 flex h-8 items-center gap-1.5 rounded-lg bg-slate-100 px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-200">
                  <Eraser className="size-3.5" /> Löschen
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <input
                  autoFocus
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="Vor- und Nachname"
                  maxLength={60}
                  className="h-11 w-full rounded-lg bg-surface-1 px-3 text-base ring-1 ring-line focus:outline-none focus:ring-2 focus:ring-accent"
                />
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {SCRIPT_FONTS.map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setFont(f)}
                      className={`h-16 truncate rounded-xl bg-white px-3 text-2xl ring-1 transition ${font === f ? 'ring-2 ring-accent' : 'ring-line hover:ring-fg-subtle'}`}
                      style={{ fontFamily: f, color }}
                    >
                      {text.trim() || 'Unterschrift'}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center gap-3">
              <span className="text-sm text-fg-muted">Farbe</span>
              {INK.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  className={`size-8 rounded-full ring-2 ring-offset-2 ring-offset-surface-2 ${color === c ? 'ring-accent' : 'ring-transparent'}`}
                  style={{ background: c }}
                  aria-label={`Farbe ${c}`}
                />
              ))}
              <label className="ml-auto flex items-center gap-2 text-sm">
                <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="size-4 accent-[var(--color-accent)]" />
                Verschlüsselt merken
              </label>
            </div>
          </>
        )}

        {error && (
          <p role="alert" className="mt-3 text-sm text-danger">
            {error}
          </p>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="h-10 rounded-lg bg-surface-3 px-4 text-sm font-semibold hover:bg-surface-4">
            Abbrechen
          </button>
          {tab !== 'saved' && (
            <button type="button" onClick={() => void use()} className="h-10 rounded-lg bg-accent px-4 text-sm font-bold text-surface-0 hover:bg-accent-strong">
              Einfügen
            </button>
          )}
        </div>
        <p className="mt-3 text-xs text-fg-subtle">Nach dem Einfügen kannst du die Unterschrift auf der Seite verschieben und an den Ecken größer oder kleiner ziehen.</p>
      </div>
    </div>
  )
}
