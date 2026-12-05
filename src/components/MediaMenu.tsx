import { useCallback, useEffect, useRef, useState } from 'react'
import { AudioLines, FastForward, Pause, PictureInPicture2, Play, Repeat, Rewind, RotateCcw, TriangleAlert } from 'lucide-react'
import type { MediaCommand, MediaFx, MediaStatus } from '@shared/types'
import { localMedia } from '@/lib/localMedia'
import type { Tab } from '@/types'
import { Popover } from './Popover'

/**
 * Medien-Werkzeug in der Toolbar: steuert Video/Audio im aktiven Tab.
 * Wiedergabe (Loop, A–B, Tempo, Bild-in-Bild) gilt pro Tab,
 * Klang (EQ, Boost, Stimme) und Bild (Helligkeit, Kontrast, Farbe, Schärfe) gelten überall.
 */

interface Props {
  tab: Tab | undefined
  fx: MediaFx
  onFx: (fx: MediaFx) => void
}

const EQ_LABELS = ['31', '62', '125', '250', '500', '1k', '2k', '4k', '8k', '16k']
const PRESETS: Record<string, number[]> = {
  Neutral: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  Bass: [6, 5, 4, 2, 0, 0, 0, 0, 0, 0],
  'Film-Stimmen': [-3, -2, -1, 0, 1, 3, 4, 3, 1, 0],
  Musik: [3, 2, 1, 0, -1, 0, 1, 2, 3, 3],
  Klarheit: [0, 0, 0, -1, -1, 0, 2, 3, 4, 3],
  Nacht: [-4, -3, -2, 0, 1, 2, 2, 1, 0, -1]
}

const fmt = (s: number): string => {
  if (!Number.isFinite(s)) return '–'
  const m = Math.floor(s / 60)
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`
}

const chip = (on: boolean): string =>
  `h-8 rounded-lg px-2.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40 ${
    on ? 'bg-accent text-surface-0' : 'bg-surface-3 text-fg hover:bg-surface-4'
  }`

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${checked ? 'bg-accent' : 'bg-surface-4'}`}
    >
      <span className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition-all ${checked ? 'left-[22px]' : 'left-0.5'}`} />
    </button>
  )
}

function Slider({ label, value, min, max, step, onChange, show }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; show: string }) {
  return (
    <label className="grid grid-cols-[6.5rem_1fr_3rem] items-center gap-2 text-xs">
      <span className="text-fg-muted">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="accent-[var(--color-accent)]" />
      <span className="text-right tabular-nums">{show}</span>
    </label>
  )
}

export function MediaMenu({ tab, fx, onFx }: Props) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null)
  const [section, setSection] = useState<'play' | 'sound' | 'picture'>('play')
  const [status, setStatus] = useState<MediaStatus | null>(null)
  const [local, setLocal] = useState(fx)
  const btn = useRef<HTMLButtonElement>(null)
  const pushTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => setLocal(fx), [fx])

  const send = useCallback(
    async (cmd: MediaCommand): Promise<void> => {
      if (!tab) return setStatus(null)
      if (tab.kind === 'player') setStatus(localMedia(cmd))
      else if (tab.kind === 'web' && tab.webContentsId) setStatus(await window.browser.media.command(tab.webContentsId, cmd))
      else setStatus(null)
    },
    [tab?.id, tab?.kind, tab?.webContentsId]
  )

  // solange offen: Status (Zeit, Loop …) jede Sekunde auffrischen
  useEffect(() => {
    if (!pos) return
    void send({ type: 'status' })
    const id = setInterval(() => void send({ type: 'status' }), 1000)
    return () => clearInterval(id)
  }, [pos, send])

  /** Regler sofort lokal anzeigen, gespeichert/verteilt wird gebündelt. */
  const changeFx = (next: MediaFx): void => {
    setLocal(next)
    if (pushTimer.current) clearTimeout(pushTimer.current)
    pushTimer.current = setTimeout(() => onFx(next), 120)
  }
  const audio = (patch: Partial<MediaFx['audio']>): void => changeFx({ ...local, audio: { ...local.audio, ...patch } })
  const video = (patch: Partial<MediaFx['video']>): void => changeFx({ ...local, video: { ...local.video, ...patch } })
  const preset = Object.entries(PRESETS).find(([, g]) => g.every((v, i) => v === local.audio.eq[i]))?.[0]

  const active = !!tab?.audible || local.audio.enabled || local.video.enabled
  const s = status

  return (
    <>
      <button
        ref={btn}
        type="button"
        title="Medien: Wiedergabe, Klang & Bild"
        aria-label="Medien: Wiedergabe, Klang und Bild"
        onClick={() => {
          const r = btn.current?.getBoundingClientRect()
          setPos(pos || !r ? null : { x: r.right, y: r.bottom + 6 })
        }}
        className={`grid size-8 shrink-0 place-items-center rounded-lg transition-colors hover:bg-surface-3 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
          active ? 'text-accent' : 'text-fg-muted'
        }`}
      >
        <AudioLines className="size-4" />
      </button>

      <Popover open={!!pos} onClose={() => setPos(null)} x={pos?.x ?? 0} y={pos?.y ?? 0} align="right" label="Medien">
        <div className="w-[360px] max-w-[calc(100vw-2rem)] p-1">
          <div className="mb-2 grid grid-cols-3 gap-1 rounded-lg bg-surface-3/60 p-1" role="tablist">
            {(
              [
                ['play', 'Wiedergabe'],
                ['sound', 'Klang'],
                ['picture', 'Bild']
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={section === id}
                onClick={() => setSection(id)}
                className={`h-8 rounded-md text-xs font-semibold ${section === id ? 'bg-surface-1 text-fg shadow' : 'text-fg-muted hover:text-fg'}`}
              >
                {label}
              </button>
            ))}
          </div>

          {section === 'play' &&
            (!s ? (
              <p className="px-2 py-4 text-center text-sm text-fg-muted">In diesem Tab läuft gerade kein Video oder Audio.</p>
            ) : (
              <div className="space-y-3 px-1">
                <div className="flex items-center gap-1">
                  <button type="button" className={chip(false)} onClick={() => void send({ type: 'seek', delta: -10 })} aria-label="10 Sekunden zurück">
                    <Rewind className="size-4" />
                  </button>
                  <button type="button" className={chip(false)} onClick={() => void send({ type: 'toggle' })} aria-label={s.playing ? 'Pause' : 'Abspielen'}>
                    {s.playing ? <Pause className="size-4" /> : <Play className="size-4" />}
                  </button>
                  <button type="button" className={chip(false)} onClick={() => void send({ type: 'seek', delta: 10 })} aria-label="10 Sekunden vor">
                    <FastForward className="size-4" />
                  </button>
                  <span className="ml-auto text-xs tabular-nums text-fg-muted">
                    {fmt(s.time)} / {fmt(s.duration)}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1">
                  <button type="button" className={`${chip(s.loop)} flex items-center gap-1.5`} aria-pressed={s.loop} onClick={() => void send({ type: 'loop', on: !s.loop })}>
                    <Repeat className="size-3.5" /> Endlos-Loop
                  </button>
                  <button type="button" className={`${chip(s.pip)} flex items-center gap-1.5`} aria-pressed={s.pip} onClick={() => void send({ type: 'pip' })}>
                    <PictureInPicture2 className="size-3.5" /> Bild-in-Bild
                  </button>
                </div>
                <div>
                  <div className="mb-1 text-xs font-semibold text-fg-muted">A–B-Loop (Abschnitt wiederholen)</div>
                  <div className="flex flex-wrap gap-1">
                    <button type="button" className={chip(s.a !== null)} onClick={() => void send({ type: 'ab', point: 'a' })}>
                      A {s.a !== null ? fmt(s.a) : 'setzen'}
                    </button>
                    <button type="button" className={chip(s.b !== null)} onClick={() => void send({ type: 'ab', point: 'b' })}>
                      B {s.b !== null ? fmt(s.b) : 'setzen'}
                    </button>
                    {(s.a !== null || s.b !== null) && (
                      <button type="button" className={chip(false)} onClick={() => void send({ type: 'ab', point: 'clear' })}>
                        Aufheben
                      </button>
                    )}
                  </div>
                </div>
                <div>
                  <div className="mb-1 text-xs font-semibold text-fg-muted">Tempo</div>
                  <div className="flex flex-wrap gap-1">
                    {[0.5, 0.75, 1, 1.25, 1.5, 2, 3].map((r) => (
                      <button key={r} type="button" className={chip(Math.abs(s.rate - r) < 0.01)} onClick={() => void send({ type: 'rate', rate: r })}>
                        {String(r).replace('.', ',')}×
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ))}

          {section === 'sound' && (
            <div className="space-y-3 px-1">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold">
                  Klangverbesserung
                  {s?.fxActive && <span className="ml-2 rounded bg-ok/15 px-1.5 py-0.5 text-[10px] font-bold uppercase text-ok">aktiv</span>}
                </span>
                <Switch label="Klangverbesserung" checked={local.audio.enabled} onChange={(v) => audio({ enabled: v })} />
              </div>
              {s?.fxBlocked && (
                <p className="flex gap-2 rounded-lg bg-danger/10 p-2 text-xs text-danger">
                  <TriangleAlert className="size-4 shrink-0" />
                  Dieses Video ist kopiergeschützt oder kommt von einem fremden Server – hier kann der Klang nicht verändert werden.
                </p>
              )}
              <fieldset disabled={!local.audio.enabled} className="space-y-3 disabled:opacity-45">
                <div className="flex flex-wrap gap-1">
                  {Object.keys(PRESETS).map((name) => (
                    <button key={name} type="button" className={chip(preset === name)} onClick={() => audio({ eq: PRESETS[name] })}>
                      {name}
                    </button>
                  ))}
                </div>
                <div className="flex justify-between gap-0.5 rounded-lg bg-surface-3/50 px-1 py-2">
                  {EQ_LABELS.map((l, i) => (
                    <label key={l} className="flex w-7 flex-col items-center gap-1 text-[10px] text-fg-subtle">
                      <span className="tabular-nums text-fg-muted">{local.audio.eq[i] > 0 ? `+${local.audio.eq[i]}` : local.audio.eq[i]}</span>
                      <input
                        type="range"
                        min={-12}
                        max={12}
                        step={1}
                        value={local.audio.eq[i]}
                        aria-label={`${l} Hz`}
                        onChange={(e) => audio({ eq: local.audio.eq.map((v, j) => (j === i ? Number(e.target.value) : v)) })}
                        style={{ writingMode: 'vertical-lr', direction: 'rtl' }}
                        className="h-24 w-5 accent-[var(--color-accent)]"
                      />
                      {l}
                    </label>
                  ))}
                </div>
                <Slider label="Lautstärke-Boost" value={local.audio.boost} min={100} max={300} step={5} onChange={(v) => audio({ boost: v })} show={`${local.audio.boost} %`} />
                <Slider label="Stimmen-Booster" value={local.audio.voice} min={0} max={1} step={0.05} onChange={(v) => audio({ voice: v })} show={`${Math.round(local.audio.voice * 100)} %`} />
                <p className="text-[11px] text-fg-subtle">Ein Limiter verhindert Übersteuern, auch bei viel Boost. Gilt für alle Tabs.</p>
              </fieldset>
            </div>
          )}

          {section === 'picture' && (
            <div className="space-y-3 px-1">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold">Bildverbesserung</span>
                <Switch label="Bildverbesserung" checked={local.video.enabled} onChange={(v) => video({ enabled: v })} />
              </div>
              <fieldset disabled={!local.video.enabled} className="space-y-2 disabled:opacity-45">
                <Slider label="Helligkeit" value={local.video.brightness} min={0.5} max={1.5} step={0.05} onChange={(v) => video({ brightness: v })} show={`${Math.round(local.video.brightness * 100)} %`} />
                <Slider label="Kontrast" value={local.video.contrast} min={0.5} max={1.5} step={0.05} onChange={(v) => video({ contrast: v })} show={`${Math.round(local.video.contrast * 100)} %`} />
                <Slider label="Farbe" value={local.video.saturation} min={0} max={2} step={0.05} onChange={(v) => video({ saturation: v })} show={`${Math.round(local.video.saturation * 100)} %`} />
                <Slider label="Schärfe" value={local.video.sharpen} min={0} max={1} step={0.05} onChange={(v) => video({ sharpen: v })} show={`${Math.round(local.video.sharpen * 100)} %`} />
                <button type="button" className={`${chip(false)} flex items-center gap-1.5`} onClick={() => video({ brightness: 1, contrast: 1, saturation: 1, sharpen: 0 })}>
                  <RotateCcw className="size-3.5" /> Zurücksetzen
                </button>
              </fieldset>
              <p className="text-[11px] text-fg-subtle">Schärfe kostet bei 4K-Videos spürbar Leistung. Gilt für alle Tabs.</p>
            </div>
          )}
        </div>
      </Popover>
    </>
  )
}
