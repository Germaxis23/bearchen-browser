import { useEffect, useState, type ReactNode } from 'react'
import { Brain, Crop, Eye, ImagePlus, Plus, RotateCcw, ScanFace, Sparkles, SunMedium, Trash2, Wand2 } from 'lucide-react'
import { DEFAULT_SETTINGS, type CameraBackground, type CameraBackgroundImage, type CameraFilter, type CameraFx, type MediaFx } from '@shared/types'
import { localMedia } from '@/lib/localMedia'

/**
 * Kamera-Verbesserung (Einstellungen → Audio & Kamera).
 * KI-Teil (Person/Haut/Haare und Gesichter erkennen, MediaPipe) läuft lokal in einem eigenen
 * Hintergrundprozess; Licht, Entrauschen, Hintergrund, Framing und Hochskalierung (FSRCNN)
 * rechnet die Grafikkarte. Gilt für alle Webseiten (Videoanrufe) und die Vorschau.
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

const BACKGROUNDS: { id: CameraBackground; label: string }[] = [
  { id: 'none', label: 'Aus' },
  { id: 'blur', label: 'Weichzeichnen' },
  { id: 'color', label: 'Farbe' },
  { id: 'image', label: 'Bild' }
]

const COLORS = ['#2b2f3a', '#0f172a', '#e5e7eb', '#f59e0b', '#14532d', '#1e3a8a', '#7c2d12']

type Stats = { active: number; luma: number; gain: number; ai: boolean; gpu: boolean; ms: number; person: number; faces: number; superRes: boolean; supported: boolean }
type Helper = { cameraStats(): Stats }
const helper = (): Helper | undefined => (globalThis as unknown as Record<symbol, Helper | undefined>)[Symbol.for('baerchen.media')]

function Slider({ label, value, min, max, step, format, onChange }: { label: string; value: number; min: number; max: number; step: number; format: (v: number) => string; onChange: (v: number) => void }) {
  return (
    <label className="block">
      <span className="flex justify-between text-sm">
        <span>{label}</span>
        <span className="tabular-nums text-fg-muted">{format(value)}</span>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="mt-1 h-6 w-full accent-[var(--color-accent)]" />
    </label>
  )
}

function Check({ checked, onChange, title, hint, icon }: { checked: boolean; onChange: (v: boolean) => void; title: string; hint?: ReactNode; icon?: ReactNode }) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg bg-surface-1 p-3 ring-1 ring-line">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-4 shrink-0 accent-[var(--color-accent)]" />
      {icon}
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">{title}</span>
        {hint && <span className="block text-xs text-fg-muted">{hint}</span>}
      </span>
    </label>
  )
}

function Section({ title, icon, children }: { title: string; icon: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h3 className="flex items-center gap-2 text-sm font-bold">
        {icon}
        {title}
      </h3>
      {children}
    </section>
  )
}

const pct = (v: number): string => `${Math.round(v * 100)} %`
const signed = (v: number): string => (v === 0 ? '0' : `${v > 0 ? '+' : ''}${Math.round(v * 100)}`)
const chip = (on: boolean): string =>
  `min-h-11 rounded-lg px-3 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${on ? 'bg-accent/15 text-fg ring-2 ring-accent' : 'text-fg-muted ring-1 ring-line hover:bg-surface-3'}`

export function CameraFxPanel({ fx, onChange, previewing }: Props) {
  const cam = { ...DEFAULT_SETTINGS.mediaFx.camera, ...(fx.camera ?? {}) }
  const set = (patch: Partial<CameraFx>): void => onChange({ ...cam, ...patch })
  const [stats, setStats] = useState<Stats | null>(null)
  const [images, setImages] = useState<CameraBackgroundImage[]>([])

  // Messwerte der Vorschau anzeigen
  useEffect(() => {
    if (!previewing) return setStats(null)
    const t = window.setInterval(() => setStats(helper()?.cameraStats() ?? null), 700)
    return () => window.clearInterval(t)
  }, [previewing])

  useEffect(() => {
    if (cam.enabled && cam.background === 'image') void window.browser.cameraBackgrounds.list().then(setImages)
  }, [cam.enabled, cam.background])

  /** Gedrückt halten: Vorschau kurz ohne Verbesserung (nur hier, nicht in laufenden Anrufen) */
  const compare = (raw: boolean): void => void localMedia({ type: 'fx', fx: { ...fx, camera: { ...cam, enabled: raw ? false : cam.enabled } } })

  const addImage = async (): Promise<void> => {
    const img = await window.browser.cameraBackgrounds.add()
    if (!img) return
    setImages(await window.browser.cameraBackgrounds.list())
    set({ background: 'image', bgImage: img.id })
  }
  const removeImage = async (id: string): Promise<void> => {
    setImages(await window.browser.cameraBackgrounds.remove(id))
    if (cam.bgImage === id) set({ bgImage: null })
  }

  const live = stats && stats.active > 0 ? stats : null
  const light = !live || !cam.auto ? null : live.gain > 1.6 ? 'Wenig Licht erkannt – Nachtsicht hellt auf und entrauscht' : live.gain < 0.85 ? 'Sehr hell – wird etwas zurückgenommen' : 'Licht passt – nur Feinabstimmung'
  const aiNeeded = cam.background !== 'none' || cam.faceLight || cam.framing || cam.soft > 0 || cam.filter === 'beauty'
  const aiLine = !live
    ? null
    : !aiNeeded
      ? null
      : live.ai
        ? `KI aktiv (${live.gpu ? 'Grafikkarte' : 'Prozessor'}, ${Math.round(live.ms)} ms) · ${live.person > 0.03 ? 'Person erkannt' : 'keine Person'} · ${live.faces === 1 ? '1 Gesicht' : `${live.faces} Gesichter`}${live.superRes ? ' · KI-Hochskalierung an' : ''}`
        : 'KI startet …'

  return (
    <div className="space-y-5 rounded-xl bg-surface-2/60 p-4 ring-1 ring-line">
      <div className="flex items-start gap-3">
        <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent/15 text-accent">
          <Sparkles className="size-5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold">Kamera-Verbesserung mit KI</div>
          <div className="text-sm text-fg-muted">Nachtsicht, Gesicht richtig belichten, Hintergrund weich oder ersetzt, Auto-Framing und KI-Hochskalierung – live in jedem Videoanruf. Alles läuft lokal auf deinem Rechner.</div>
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
          {aiLine && (
            <p className="flex items-center gap-2 rounded-lg bg-accent/10 px-3 py-2 text-xs text-fg" aria-live="polite">
              <Brain className="size-4 shrink-0 text-accent" /> {aiLine}
            </p>
          )}

          <Section title="Licht" icon={<SunMedium className="size-4 text-accent" />}>
            <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
              <Check checked={cam.auto} onChange={(v) => set({ auto: v })} title="Automatisches Licht & Weißabgleich" hint={light ?? 'Misst das Bild laufend und regelt weich nach.'} />
              <Check checked={cam.faceLight} onChange={(v) => set({ faceLight: v })} title="Gesicht richtig belichten (KI)" hint="Auch bei Fenster oder Lampe im Rücken." />
            </div>
            <div className="grid grid-cols-1 gap-x-6 gap-y-3 md:grid-cols-2">
              <Slider label="Nachtsicht & HDR" value={cam.hdr} min={0} max={1} step={0.05} format={pct} onChange={(v) => set({ hdr: v })} />
              <Slider label="Helligkeit" value={cam.brightness} min={-1} max={1} step={0.05} format={signed} onChange={(v) => set({ brightness: v })} />
            </div>
          </Section>

          <Section title="Hintergrund (KI)" icon={<Wand2 className="size-4 text-accent" />}>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label="Hintergrund">
              {BACKGROUNDS.map((b) => (
                <button key={b.id} type="button" role="radio" aria-checked={cam.background === b.id} onClick={() => set({ background: b.id })} className={chip(cam.background === b.id)}>
                  {b.label}
                </button>
              ))}
            </div>
            {cam.background === 'blur' && <Slider label="Stärke" value={cam.bgBlur} min={0} max={1} step={0.05} format={pct} onChange={(v) => set({ bgBlur: v })} />}
            {cam.background === 'color' && (
              <div className="flex flex-wrap items-center gap-2">
                {COLORS.map((c) => (
                  <button key={c} type="button" aria-label={`Farbe ${c}`} aria-pressed={cam.bgColor === c} onClick={() => set({ bgColor: c })} className={`size-11 rounded-lg ring-offset-2 ring-offset-surface-2 ${cam.bgColor === c ? 'ring-2 ring-accent' : 'ring-1 ring-line'}`} style={{ background: c }} />
                ))}
                <label className="flex h-11 items-center gap-2 rounded-lg px-3 text-sm ring-1 ring-line">
                  Eigene
                  <input type="color" value={cam.bgColor} onChange={(e) => set({ bgColor: e.target.value })} className="h-7 w-9 cursor-pointer rounded bg-transparent" />
                </label>
              </div>
            )}
            {cam.background === 'image' && (
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
                {images.map((img) => (
                  <div key={img.id} className="group relative">
                    <button type="button" onClick={() => set({ bgImage: img.id })} aria-pressed={cam.bgImage === img.id} aria-label="Hintergrundbild wählen" className={`block aspect-video w-full overflow-hidden rounded-lg ${cam.bgImage === img.id ? 'ring-2 ring-accent' : 'ring-1 ring-line'}`}>
                      <img src={img.thumb} alt="" className="size-full object-cover" />
                    </button>
                    <button type="button" onClick={() => void removeImage(img.id)} aria-label="Bild entfernen" className="absolute right-1 top-1 grid size-7 place-items-center rounded-md bg-black/60 text-white opacity-0 transition group-hover:opacity-100 focus-visible:opacity-100">
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                ))}
                <button type="button" onClick={() => void addImage()} className="flex aspect-video w-full flex-col items-center justify-center gap-1 rounded-lg text-xs text-fg-muted border border-dashed border-line hover:bg-surface-3">
                  {images.length ? <Plus className="size-5" /> : <ImagePlus className="size-5" />}
                  Bild hinzufügen
                </button>
              </div>
            )}
          </Section>

          <Section title="Bildausschnitt" icon={<Crop className="size-4 text-accent" />}>
            <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
              <Check checked={cam.framing} onChange={(v) => set({ framing: v })} title="Auto-Framing (KI)" hint="Der Ausschnitt folgt dir sanft, wenn du dich bewegst." icon={<ScanFace className="size-4 text-accent" />} />
              <Check checked={cam.superRes} onChange={(v) => set({ superRes: v })} title="KI-Hochskalierung" hint="Beim Hineinzoomen rechnet ein neuronales Netz Details nach." />
              <Check checked={cam.mirror} onChange={(v) => set({ mirror: v })} title="Spiegeln" hint="So sehen dich auch die anderen." />
              <Check checked={cam.flip} onChange={(v) => set({ flip: v })} title="Um 180° drehen" hint="Falls die Kamera kopfüber hängt." />
            </div>
            <Slider label={cam.framing ? 'Zoom (zusätzlich zum Framing)' : 'Zoom'} value={cam.zoom} min={1} max={2.5} step={0.05} format={(v) => `${v.toFixed(2).replace('.', ',')}×`} onChange={(v) => set({ zoom: v })} />
          </Section>

          <Section title="Bildqualität" icon={<Sparkles className="size-4 text-accent" />}>
            <div className="grid grid-cols-1 gap-x-6 gap-y-3 md:grid-cols-2">
              <Slider label="Entrauschen" value={cam.denoise} min={0} max={1} step={0.05} format={pct} onChange={(v) => set({ denoise: v })} />
              <Slider label="Schärfe" value={cam.sharpen} min={0} max={1} step={0.05} format={pct} onChange={(v) => set({ sharpen: v })} />
              <Slider label="Haut weichzeichnen (KI)" value={cam.soft} min={0} max={1} step={0.05} format={pct} onChange={(v) => set({ soft: v })} />
            </div>
            <Check checked={cam.flicker} onChange={(v) => set({ flicker: v })} title="Flimmerschutz" hint="Gegen Streifen und Pulsieren bei Neon- oder LED-Licht." />
          </Section>

          <Section title="Filter" icon={<Sparkles className="size-4 text-accent" />}>
            <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
              {FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => set({ filter: f.id })}
                  aria-pressed={cam.filter === f.id}
                  className={`flex flex-col items-center gap-1.5 rounded-lg p-1.5 text-xs transition ${cam.filter === f.id ? 'bg-accent/15 text-fg ring-2 ring-accent' : 'text-fg-muted ring-1 ring-line hover:bg-surface-3'}`}
                >
                  <span className="aspect-square w-full max-w-14 rounded-md" style={{ background: f.swatch }} />
                  <span className="w-full text-center leading-tight">{f.label}</span>
                </button>
              ))}
            </div>
            <div className="grid grid-cols-1 gap-x-6 gap-y-3 md:grid-cols-3">
              <Slider label="Kontrast" value={cam.contrast} min={0.5} max={1.5} step={0.05} format={pct} onChange={(v) => set({ contrast: v })} />
              <Slider label="Farbsättigung" value={cam.saturation} min={0} max={2} step={0.05} format={pct} onChange={(v) => set({ saturation: v })} />
              <Slider label="Farbtemperatur" value={cam.warmth} min={-1} max={1} step={0.05} format={(v) => (v === 0 ? 'neutral' : v > 0 ? `wärmer ${signed(v)}` : `kühler ${signed(v)}`)} onChange={(v) => set({ warmth: v })} />
            </div>
          </Section>

          <div className="flex flex-wrap gap-2">
            {previewing && (
              <button
                type="button"
                onPointerDown={() => compare(true)}
                onPointerUp={() => compare(false)}
                onPointerLeave={() => compare(false)}
                onKeyDown={(e) => (e.key === ' ' || e.key === 'Enter') && compare(true)}
                onKeyUp={() => compare(false)}
                className="flex h-11 items-center gap-2 rounded-lg bg-surface-3 px-4 text-sm font-semibold hover:bg-surface-4"
              >
                <Eye className="size-4" /> Gedrückt halten: Original
              </button>
            )}
            <button
              type="button"
              onClick={() => onChange({ ...DEFAULT_SETTINGS.mediaFx.camera, enabled: true })}
              className="flex h-11 items-center gap-2 rounded-lg px-4 text-sm font-semibold text-fg-muted hover:bg-surface-3 hover:text-fg"
            >
              <RotateCcw className="size-4" /> Zurücksetzen
            </button>
          </div>
          <p className="text-xs text-fg-subtle">
            Änderungen wirken sofort, auch in laufenden Anrufen. Beim Einschalten muss eine Seite die Kamera einmal neu starten. Die KI (Personen- und Gesichtserkennung von Google MediaPipe, Hochskalierung FSRCNN) ist im Browser enthalten – es wird nichts hochgeladen.
          </p>
        </>
      )}
    </div>
  )
}
