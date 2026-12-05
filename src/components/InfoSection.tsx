import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Cpu, HardDrive, Moon, RefreshCw } from 'lucide-react'
import type { ResourceReport, ResourceSample, Settings } from '@shared/types'

/**
 * Einstellungen → Info: aktueller RAM- und Festplattenverbrauch des Browsers
 * plus Verlauf der letzten 7 Stunden (Messung im Main-Process, siehe electron/resources.ts).
 */

const WINDOW_MS = 7 * 60 * 60 * 1000
const REFRESH_MS = 30_000

const nf1 = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 })
const nf0 = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 })
const timeFmt = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' })

export function formatBytes(bytes: number): string {
  const gb = bytes / 1024 ** 3
  if (gb >= 1) return `${nf1.format(gb)} GB`
  const mb = bytes / 1024 ** 2
  return `${mb >= 100 ? nf0.format(mb) : nf1.format(mb)} MB`
}

/** „Schöne“ Obergrenze für die y-Achse (1, 2, 2,5, 5 × 10^n). */
function niceMax(value: number): number {
  if (value <= 0) return 1
  const exp = 10 ** Math.floor(Math.log10(value))
  for (const m of [1, 2, 2.5, 5, 10]) if (m * exp >= value) return m * exp
  return 10 * exp
}

function Tile({ icon, label, value, sub }: { icon: ReactNode; label: string; value: string; sub: string }) {
  return (
    <div className="rounded-2xl bg-surface-1 p-5 ring-1 ring-line">
      <div className="flex items-center gap-2 text-sm text-fg-muted">
        {icon}
        {label}
      </div>
      <div className="mt-2 text-3xl font-bold tabular-nums tracking-tight">{value}</div>
      <div className="mt-1 text-xs text-fg-subtle">{sub}</div>
    </div>
  )
}

/** Aufteilung als horizontale Balken (Länge = Anteil am Gesamtwert). */
function Breakdown({ parts, total }: { parts: { label: string; bytes: number }[]; total: number }) {
  return (
    <ul className="space-y-2.5">
      {parts.map((p) => (
        <li key={p.label}>
          <div className="mb-1 flex justify-between gap-3 text-sm">
            <span className="text-fg-muted">{p.label}</span>
            <span className="tabular-nums">{formatBytes(p.bytes)}</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-surface-3">
            <div className="h-full rounded-full bg-accent" style={{ width: `${total ? Math.max(1, (p.bytes / total) * 100) : 0}%` }} />
          </div>
        </li>
      ))}
    </ul>
  )
}

/**
 * Flächen-Liniendiagramm über die letzten 7 Stunden mit Fadenkreuz-Tooltip.
 * Lücken (Browser war geschlossen) werden nicht verbunden.
 */
function HistoryChart({ samples, pick, now, intervalMs, label }: { samples: ResourceSample[]; pick: (s: ResourceSample) => number; now: number; intervalMs: number; label: string }) {
  const wrap = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(600)
  const [hover, setHover] = useState<number | null>(null)

  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(280, e.contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const height = 180
  const pad = { l: 56, r: 12, t: 12, b: 26 }
  const start = now - WINDOW_MS
  // in MB runden, damit die Achse glatte Werte zeigt (500 MB, 1 GB …)
  const max = niceMax((Math.max(...samples.map(pick), 1) * 1.1) / 1024 ** 2) * 1024 ** 2
  const x = (t: number): number => pad.l + ((t - start) / WINDOW_MS) * (width - pad.l - pad.r)
  const y = (v: number): number => pad.t + (1 - v / max) * (height - pad.t - pad.b)

  // in zusammenhängende Abschnitte teilen (Lücke > 3 Messintervalle = Browser war zu)
  const segments = useMemo(() => {
    const out: ResourceSample[][] = []
    let cur: ResourceSample[] = []
    for (const s of samples) {
      if (cur.length && s.t - cur[cur.length - 1].t > intervalMs * 3) {
        out.push(cur)
        cur = []
      }
      cur.push(s)
    }
    if (cur.length) out.push(cur)
    return out
  }, [samples, intervalMs])

  const hours = Array.from({ length: 8 }, (_, i) => now - (7 - i) * 3600_000)
  const ticks = [0, max / 2, max]
  const active = hover !== null ? samples[hover] : null

  const onMove = (e: React.PointerEvent<SVGSVGElement>): void => {
    if (!samples.length) return
    const rect = e.currentTarget.getBoundingClientRect()
    const t = start + ((e.clientX - rect.left - pad.l) / (width - pad.l - pad.r)) * WINDOW_MS
    let best = 0
    for (let i = 1; i < samples.length; i++) if (Math.abs(samples[i].t - t) < Math.abs(samples[best].t - t)) best = i
    setHover(Math.abs(samples[best].t - t) < intervalMs * 3 ? best : null)
  }

  return (
    <div ref={wrap} className="relative">
      <svg width={width} height={height} role="img" aria-label={`${label}, Verlauf der letzten 7 Stunden`} onPointerMove={onMove} onPointerLeave={() => setHover(null)} className="block touch-none">
        {ticks.map((v) => (
          <g key={v}>
            <line x1={pad.l} x2={width - pad.r} y1={y(v)} y2={y(v)} stroke="var(--color-line)" strokeWidth={1} />
            <text x={pad.l - 8} y={y(v)} dy="0.32em" textAnchor="end" className="fill-fg-subtle text-[11px] tabular-nums">
              {formatBytes(v)}
            </text>
          </g>
        ))}
        {hours.map((t, i) => (
          <text key={t} x={x(t)} y={height - 6} textAnchor={i === 0 ? 'start' : i === hours.length - 1 ? 'end' : 'middle'} className="fill-fg-subtle text-[11px] tabular-nums">
            {i === hours.length - 1 ? 'jetzt' : timeFmt.format(t)}
          </text>
        ))}
        {segments.map((seg) => {
          const line = seg.map((s, i) => `${i ? 'L' : 'M'}${x(s.t).toFixed(1)},${y(pick(s)).toFixed(1)}`).join('')
          const area = `${line}L${x(seg[seg.length - 1].t).toFixed(1)},${y(0)}L${x(seg[0].t).toFixed(1)},${y(0)}Z`
          return (
            <g key={seg[0].t}>
              <path d={area} fill="var(--color-accent)" opacity={0.14} />
              <path d={line} fill="none" stroke="var(--color-accent)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
              {seg.length === 1 && <circle cx={x(seg[0].t)} cy={y(pick(seg[0]))} r={4} fill="var(--color-accent)" />}
            </g>
          )
        })}
        {active && (
          <g pointerEvents="none">
            <line x1={x(active.t)} x2={x(active.t)} y1={pad.t} y2={y(0)} stroke="var(--color-fg-subtle)" strokeWidth={1} />
            <circle cx={x(active.t)} cy={y(pick(active))} r={5} fill="var(--color-accent)" stroke="var(--color-surface-1)" strokeWidth={2} />
          </g>
        )}
      </svg>
      {active && (
        <div
          className="pointer-events-none absolute top-1 rounded-lg bg-surface-3/95 px-2.5 py-1.5 text-xs shadow-lg ring-1 ring-line backdrop-blur"
          style={{ left: Math.min(Math.max(x(active.t) - 60, pad.l), width - 130) }}
        >
          <div className="text-fg-subtle">{timeFmt.format(active.t)} Uhr</div>
          <div className="font-semibold tabular-nums">{formatBytes(pick(active))}</div>
        </div>
      )}
      {samples.length === 0 && <p className="absolute inset-0 grid place-items-center text-sm text-fg-subtle">Noch keine Messwerte – der erste kommt nach etwa einer Minute.</p>}
    </div>
  )
}

function Panel({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="rounded-2xl bg-surface-1 p-5 ring-1 ring-line">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  )
}

function stats(samples: ResourceSample[], pick: (s: ResourceSample) => number): string {
  if (!samples.length) return 'noch keine Werte'
  const vals = samples.map(pick)
  const avg = vals.reduce((a, b) => a + b, 0) / vals.length
  return `Ø ${formatBytes(avg)} · Spitze ${formatBytes(Math.max(...vals))}`
}

export function InfoSection({ settings, onChange }: { settings: Settings; onChange: (patch: Partial<Settings>) => void }) {
  const [report, setReport] = useState<ResourceReport | null>(null)
  const [version, setVersion] = useState('')
  const [loading, setLoading] = useState(false)

  const load = (): void => {
    setLoading(true)
    void window.browser.app
      .resources()
      .then(setReport)
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    void window.browser.app.info().then((i) => setVersion(i.version))
    load()
    const id = setInterval(load, REFRESH_MS)
    return () => clearInterval(id)
  }, [])

  const ram = (s: ResourceSample): number => s.ram
  const disk = (s: ResourceSample): number => s.disk
  const tableRows = useMemo(() => {
    // ein Wert pro halbe Stunde für die Tabellenansicht
    if (!report) return []
    const rows: ResourceSample[] = []
    for (const s of report.history) if (!rows.length || s.t - rows[rows.length - 1].t >= 30 * 60_000) rows.push(s)
    return rows.reverse()
  }, [report])

  if (!report) return <p className="text-sm text-fg-muted">Messe Verbrauch …</p>

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Info</h2>
          <p className="text-sm text-fg-muted">Bärchen Browser {version} · Verbrauch wird nur lokal gemessen und nirgendwohin gesendet.</p>
        </div>
        <button
          type="button"
          onClick={load}
          disabled={loading}
          className="flex h-10 items-center gap-2 rounded-lg bg-surface-3 px-4 text-sm font-medium hover:bg-surface-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50"
        >
          <RefreshCw className={`size-4 ${loading ? 'animate-spin motion-reduce:animate-none' : ''}`} />
          Aktualisieren
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Tile icon={<Cpu className="size-4 text-accent" />} label="Arbeitsspeicher (RAM) jetzt" value={formatBytes(report.ram.total)} sub={`7 Std.: ${stats(report.history, ram)}`} />
        <Tile
          icon={<HardDrive className="size-4 text-accent" />}
          label="Festplatte (Daten & Cache)"
          value={formatBytes(report.disk.total)}
          sub={`+ ${formatBytes(report.disk.install)} Programmdateien · gemessen ${timeFmt.format(report.disk.measuredAt)} Uhr`}
        />
      </div>

      <Panel title="Arbeitsspeicher – letzte 7 Stunden" aside={<span className="text-xs text-fg-subtle">{stats(report.history, ram)}</span>}>
        <HistoryChart samples={report.history} pick={ram} now={report.now} intervalMs={report.intervalMs} label="Arbeitsspeicher" />
        <div className="mt-5">
          <Breakdown parts={report.ram.byType} total={report.ram.total} />
        </div>
      </Panel>

      <Panel title="Festplatte – letzte 7 Stunden" aside={<span className="text-xs text-fg-subtle">{stats(report.history, disk)}</span>}>
        <HistoryChart samples={report.history} pick={disk} now={report.now} intervalMs={report.intervalMs} label="Festplatte" />
        <div className="mt-5">
          <Breakdown parts={report.disk.parts} total={report.disk.total} />
        </div>
      </Panel>

      <Panel title="Arbeitsspeicher sparen">
        <div className="flex flex-wrap items-start gap-4">
          <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent/15 text-accent">
            <Moon className="size-5" />
          </div>
          <p className="min-w-0 flex-1 basis-64 text-sm text-fg-muted">
            Tabs im Hintergrund werden schlafen gelegt und laden beim Anklicken neu. Wird der RAM knapp, schickt der Browser zusätzlich die ältesten Tabs schlafen, statt
            einzufrieren. Tabs, die gerade Ton abspielen, bleiben wach.
          </p>
          <label className="text-sm">
            <span className="sr-only">Tabs schlafen legen nach</span>
            <select
              value={settings.tabSleepMinutes}
              onChange={(e) => onChange({ tabSleepMinutes: Number(e.target.value) })}
              className="h-10 rounded-lg bg-surface-2 px-3 text-sm ring-1 ring-line focus:outline-none focus:ring-2 focus:ring-accent"
            >
              <option value={10}>nach 10 Minuten</option>
              <option value={30}>nach 30 Minuten</option>
              <option value={60}>nach 1 Stunde</option>
              <option value={180}>nach 3 Stunden</option>
              <option value={0}>nur wenn RAM knapp</option>
            </select>
          </label>
        </div>
      </Panel>

      <details className="rounded-2xl bg-surface-1 p-5 ring-1 ring-line">
        <summary className="cursor-pointer text-sm font-medium text-fg-muted hover:text-fg">Verlauf als Tabelle</summary>
        <table className="mt-3 w-full text-sm tabular-nums">
          <thead className="text-left text-fg-subtle">
            <tr>
              <th className="py-1 font-medium">Uhrzeit</th>
              <th className="py-1 text-right font-medium">RAM</th>
              <th className="py-1 text-right font-medium">Festplatte</th>
            </tr>
          </thead>
          <tbody>
            {tableRows.map((s) => (
              <tr key={s.t} className="border-t border-line">
                <td className="py-1.5">{timeFmt.format(s.t)} Uhr</td>
                <td className="py-1.5 text-right">{formatBytes(s.ram)}</td>
                <td className="py-1.5 text-right">{formatBytes(s.disk)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </>
  )
}
