import { useEffect, useState } from 'react'
import { Eye, RotateCcw, Sparkles, SunMedium } from 'lucide-react'
import { DEFAULT_SETTINGS, type CameraFilter, type CameraFx, type MediaFx } from '@shared/types'
import { localMedia } from '@/lib/localMedia'

/**
 * Kamera-Verbesserung (Einstellungen → Audio & Kamera).
 * Automatik hellt dunkle Bilder auf, holt Schatten zurück und gleicht Farbstiche aus –
 * sie misst das Bild laufend und regelt weich nach. Dazu Entrauschen, Schärfen,
 * Weichzeichnen und Filter. Gilt für alle Webseiten (Videoanrufe) und die Vorschau.
 */

interface Props {
  fx: MediaFx
  onChange: (camera: CameraFx) => void
  /** Vorschau läuft gerade */
  previewing: boolean
}

const FILTERS: { id: CameraFilter; label: string; swatch: string }[] = [
  { id: 'none', label: 'Original', swatch: 'linear-gradient(135deg,#9ca3af,#e5e7eb)' },
  { id: 'warm', label: 'Warm', swatch: 'linear-gradient(135deg,#f59e0b,#fde68a)' },
  { id: 'cool', label: 'Kühl', swatch: 'linear-gradient(135deg,#3b82f6,#bfdbfe)' },
  { id: 'vivid', label: 'Lebendig', swatch: 'linear-gradient(135deg,#ec4899,#22d3ee)' },
  { id: 'cinema', label: 'Kino', swatch: 'linear-gradient(135deg,#0f766e,#fb923c)' },
  { id: 'beauty', label: 'Weich', swatch: 'linear-gradient(135deg,#fbcfe8,#fff1f2)' },
  { id: 'bw', label: 'Schwarz-Weiß', swatch: 'linear-gradient(135deg,#111827,#f9fafb)' },
  { id: 'sepia', label: 'Sepia', swatch: 'linear-gradient(135deg,#78350f,#fcd34d)' }
]

type Helper = { cameraStats(): { active: number; luma: number; gamma: number; supported: boolean } }
const helper = (): Helper | undefined => (globalThis as unknown as Record<symbol, Helper | undefined>)[Symbol.for('baerchen.media')]

function Slider({ label, value, min, max, step, format, onChange }: { label: string; value: number; min: number; max: number; step: number; format: (v: number) => string; onChange: (v: number) => void }) {
  return (
    <label className="block">
      <span className="flex justify-between text-sm">
        <span>{label}</span>
        <span className="tabular-nums text-fg-muted">{format(value)}</span>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="mt-1 w-full accent-[var(--color-accent)]" />
    </label>
  )
}

const pct = (v: number): string => `${Math.round(v * 100)} %`
const signed = (v: number): string => (v === 0 ? '0' : `${v > 0 ? '+' : ''}${Math.round(v * 100)}`)

export function CameraFxPanel({ fx, onChange, previewing }: Props) {
  const cam = fx.camera ?? DEFAULT_SETTINGS.mediaFx.camera
  const set = (patch: Partial<CameraFx>): void => onChange({ ...cam, ...patch })
  const [stats, setStats] = useState<ReturnType<Helper['cameraStats']> | null>(null)

  // gemessene Helligkeit der Vorschau anzeigen
  useEffect(() => {
    if (!previewing) return setStats(null)
    const t = window.setInterval(() => setStats(helper()?.cameraStats() ?? null), 700)
    return () => window.clearInterval(t)
  }, [previewing])

  /** Gedrückt halten: Vorschau kurz ohne Verbesserung (nur hier, nicht in laufenden Anrufen) */
  const compare = (raw: boolean): void => void localMedia({ type: 'fx', fx: { ...fx, camera: { ...cam, enabled: raw ? false : cam.enabled } } })

  const light =
    !stats || !cam.auto || !stats.active
      ? null
      : stats.gamma < 0.8
        ? 'Wenig Licht erkannt – wird aufgehellt und entrauscht'
        : stats.gamma > 1.1
          ? 'Sehr hell – wird etwas abgedunkelt'
          : 'Licht passt – nur Feinabstimmung'

  return (
    <div className="space-y-4 rounded-xl bg-surface-2/60 p-4 ring-1 ring-line">
      <div className="flex items-start gap-3">
        <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent/15 text-accent">
          <Sparkles className="size-5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold">Kamera-Verbesserung</div>
          <div className="text-sm text-fg-muted">Hellt dunkle Bilder auf, glättet Bildrauschen und gleicht Farben aus – live in jedem Videoanruf.</div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={cam.enabled}
          aria-label="Kamera-Verbesserung"
          onClick={() => set({ enabled: !cam.enabled })}
          className={`relative h-6 w-11 shrink-0 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${cam.enabled ? 'bg-accent' : 'bg-surface-4'}`}
        >
          <span className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition-all ${cam.enabled ? 'left-[22px]' : 'left-0.5'}`} />
        </button>
      </div>

      {stats && !stats.supported && <p className="text-sm text-danger">Dieser Rechner unterstützt die Live-Verbesserung nicht (WebGL2 fehlt) – das Bild bleibt unverändert.</p>}

      {cam.enabled && (
        <>
          <label className="flex cursor-pointer items-center gap-3 rounded-lg bg-surface-1 p-3 ring-1 ring-line">
            <input type="checkbox" checked={cam.auto} onChange={(e) => set({ auto: e.target.checked })} className="size-4 accent-[var(--color-accent)]" />
            <SunMedium className="size-4 text-accent" />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold">Automatisches Licht & Weißabgleich</span>
              <span className="block text-xs text-fg-muted">{light ?? 'Misst das Bild laufend und regelt Helligkeit, Schatten und Farbstich weich nach.'}</span>
            </span>
          </label>

          <div>
            <div className="mb-2 text-sm font-semibold">Filter</div>
            <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
              {FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => set({ filter: f.id })}
                  aria-pressed={cam.filter === f.id}
                  className={`flex flex-col items-center gap-1.5 rounded-lg p-1.5 text-xs transition ${cam.filter === f.id ? 'bg-accent/15 text-fg ring-2 ring-accent' : 'text-fg-muted ring-1 ring-line hover:bg-surface-3'}`}
                >
                  <span className="aspect-square w-full rounded-md" style={{ background: f.swatch }} />
                  <span className="truncate">{f.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-x-6 gap-y-3 md:grid-cols-2">
            <Slider label="Helligkeit" value={cam.brightness} min={-1} max={1} step={0.05} format={signed} onChange={(v) => set({ brightness: v })} />
            <Slider label="Kontrast" value={cam.contrast} min={0.5} max={1.5} step={0.05} format={pct} onChange={(v) => set({ contrast: v })} />
            <Slider label="Farbsättigung" value={cam.saturation} min={0} max={2} step={0.05} format={pct} onChange={(v) => set({ saturation: v })} />
            <Slider label="Farbtemperatur" value={cam.warmth} min={-1} max={1} step={0.05} format={(v) => (v === 0 ? 'neutral' : v > 0 ? `wärmer ${signed(v)}` : `kühler ${signed(v)}`)} onChange={(v) => set({ warmth: v })} />
            <Slider label="Entrauschen" value={cam.denoise} min={0} max={1} step={0.05} format={pct} onChange={(v) => set({ denoise: v })} />
            <Slider label="Schärfe" value={cam.sharpen} min={0} max={1} step={0.05} format={pct} onChange={(v) => set({ sharpen: v })} />
            <Slider label="Haut weichzeichnen" value={cam.soft} min={0} max={1} step={0.05} format={pct} onChange={(v) => set({ soft: v })} />
          </div>

          <div className="flex flex-wrap gap-2">
            {previewing && (
              <button
                type="button"
                onPointerDown={() => compare(true)}
                onPointerUp={() => compare(false)}
                onPointerLeave={() => compare(false)}
                className="flex h-10 items-center gap-2 rounded-lg bg-surface-3 px-4 text-sm font-semibold hover:bg-surface-4"
              >
                <Eye className="size-4" /> Gedrückt halten: Original
              </button>
            )}
            <button
              type="button"
              onClick={() => onChange({ ...DEFAULT_SETTINGS.mediaFx.camera, enabled: true })}
              className="flex h-10 items-center gap-2 rounded-lg px-4 text-sm font-semibold text-fg-muted hover:bg-surface-3 hover:text-fg"
            >
              <RotateCcw className="size-4" /> Zurücksetzen
            </button>
          </div>
          <p className="text-xs text-fg-subtle">Änderungen wirken sofort, auch in laufenden Anrufen. Beim Einschalten muss eine Seite die Kamera einmal neu starten.</p>
        </>
      )}
    </div>
  )
}
