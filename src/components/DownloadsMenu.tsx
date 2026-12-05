import { useEffect, useRef, useState } from 'react'
import { Archive, Clapperboard, FileText, ArrowDownToLine, CircleCheck, FileArchive, FolderOpen, LoaderCircle, PackageOpen, ShieldAlert, ShieldCheck, Trash2, TriangleAlert, X } from 'lucide-react'
import type { ActionResult, DownloadEntry } from '@shared/types'
import { Popover } from './Popover'

/**
 * Download-Knopf in der Toolbar mit Liste, Prüfergebnis (Defender, Zipbomben, getarnte Dateien)
 * und Archiv-Werkzeug (entpacken: zip/7z/rar, packen: zip/7z).
 */

function size(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1).replace('.', ',')} GB`
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1).replace('.', ',')} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

function Status({ d }: { d: DownloadEntry }) {
  if (d.state === 'progress' || d.state === 'paused') {
    const pct = d.total ? Math.round((d.received / d.total) * 100) : null
    return (
      <div className="mt-1.5">
        <div className="h-1.5 overflow-hidden rounded-full bg-surface-4">
          <div className={`h-full rounded-full bg-accent transition-[width] ${pct === null ? 'w-1/3 animate-pulse' : ''}`} style={pct === null ? undefined : { width: `${pct}%` }} />
        </div>
        <div className="mt-1 text-xs text-fg-subtle tabular-nums">
          {size(d.received)}
          {d.total ? ` von ${size(d.total)}` : ''}
        </div>
      </div>
    )
  }
  if (d.state !== 'completed') return <div className="mt-1 text-xs text-fg-subtle">{d.state === 'cancelled' ? 'Abgebrochen' : 'Unterbrochen'}</div>
  const c = d.check
  const style = {
    pending: ['text-fg-subtle', LoaderCircle],
    checking: ['text-fg-muted', LoaderCircle],
    clean: ['text-ok', ShieldCheck],
    warn: ['text-accent', TriangleAlert],
    danger: ['text-danger', ShieldAlert],
    skipped: ['text-fg-subtle', CircleCheck]
  } as const
  const [color, Icon] = style[c.status]
  const label = { pending: 'Wartet auf Prüfung', checking: 'Wird geprüft …', clean: 'Geprüft – sicher', warn: 'Vorsicht', danger: 'Gefährlich', skipped: 'Fertig' }[c.status]
  return (
    <div className={`mt-1 text-xs ${color}`}>
      <div className="flex items-center gap-1.5 font-semibold">
        <Icon className={`size-3.5 ${c.status === 'checking' || c.status === 'pending' ? 'animate-spin motion-reduce:animate-none' : ''}`} />
        {label}
      </div>
      {c.status !== 'checking' &&
        c.notes.map((n) => (
          <div key={n} className="mt-0.5 text-fg-muted">
            {n}
          </div>
        ))}
    </div>
  )
}

const small = 'flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold hover:bg-surface-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40'

export function DownloadsMenu() {
  const api = window.browser
  const [list, setList] = useState<DownloadEntry[]>([])
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null)
  const [msg, setMsg] = useState<ActionResult | null>(null)
  const [busy, setBusy] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const known = useRef(new Set<string>())

  const openMenu = (): void => {
    const r = btn.current?.getBoundingClientRect()
    if (r) setPos({ x: r.right, y: r.bottom + 6 })
  }

  useEffect(() => {
    void api.downloads.list().then((l) => {
      l.forEach((d) => known.current.add(d.id))
      setList(l)
    })
    return api.downloads.onChanged((l) => {
      // neuer Download → Liste kurz aufklappen
      if (l.some((d) => !known.current.has(d.id))) openMenu()
      l.forEach((d) => known.current.add(d.id))
      setList(l)
    })
  }, [])

  const run = async (p: Promise<ActionResult | null>): Promise<void> => {
    setBusy(true)
    setMsg(null)
    const r = await p.finally(() => setBusy(false))
    if (r) setMsg(r)
  }

  const active = list.filter((d) => d.state === 'progress' || d.state === 'paused')
  const danger = list.some((d) => d.check.status === 'danger')
  const pct = active.length ? Math.round((active.reduce((s, d) => s + d.received, 0) / Math.max(1, active.reduce((s, d) => s + (d.total || d.received), 0))) * 100) : null

  return (
    <>
      <button
        ref={btn}
        type="button"
        onClick={() => (pos ? setPos(null) : openMenu())}
        title="Downloads & Archive"
        aria-label="Downloads & Archive"
        className={`relative grid size-8 shrink-0 place-items-center rounded-lg transition-colors hover:bg-surface-3 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
          active.length ? 'text-accent' : danger ? 'text-danger' : 'text-fg-muted'
        }`}
      >
        <ArrowDownToLine className="size-4" />
        {pct !== null && (
          <svg className="absolute inset-0 -rotate-90" viewBox="0 0 32 32" aria-hidden>
            <circle cx="16" cy="16" r="14" fill="none" stroke="currentColor" strokeOpacity="0.2" strokeWidth="2" />
            <circle cx="16" cy="16" r="14" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray={`${(pct / 100) * 88} 88`} strokeLinecap="round" />
          </svg>
        )}
      </button>

      <Popover open={!!pos} onClose={() => setPos(null)} x={pos?.x ?? 0} y={pos?.y ?? 0} align="right" label="Downloads">
        <div className="w-[380px] max-w-[calc(100vw-2rem)]">
          <div className="flex items-center justify-between px-2 pb-1 pt-1">
            <span className="font-semibold">Downloads</span>
            {list.some((d) => d.state !== 'progress') && (
              <button type="button" className="text-xs text-fg-subtle hover:text-fg" onClick={() => void api.downloads.clear().then(setList)}>
                Liste leeren
              </button>
            )}
          </div>
          <div className="max-h-[55vh] overflow-y-auto">
            {list.length === 0 && <p className="px-2 py-4 text-center text-sm text-fg-muted">Noch keine Downloads. Jeder Download wird automatisch geprüft.</p>}
            {list.map((d) => {
              const done = d.state === 'completed'
              const blocked = d.check.status === 'danger' || d.check.status === 'checking' || d.removed
              return (
                <div key={d.id} className={`m-1 rounded-lg p-2.5 ${d.check.status === 'danger' ? 'bg-danger/10 ring-1 ring-danger/30' : 'bg-surface-3/50'}`}>
                  <div className="flex items-start gap-2">
                    {d.archive ? <FileArchive className="mt-0.5 size-4 shrink-0 text-fg-muted" /> : <ArrowDownToLine className="mt-0.5 size-4 shrink-0 text-fg-muted" />}
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium" title={d.filename}>
                        {d.filename}
                      </div>
                      <Status d={d} />
                    </div>
                    {(d.state === 'progress' || d.state === 'paused') && (
                      <button type="button" className="grid size-7 place-items-center rounded-md text-fg-subtle hover:bg-surface-4 hover:text-fg" onClick={() => void api.downloads.cancel(d.id)} aria-label="Abbrechen">
                        <X className="size-4" />
                      </button>
                    )}
                  </div>
                  {done && !d.removed && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      <button type="button" className={small} disabled={blocked} onClick={() => void api.downloads.open(d.id).then((e) => e && setMsg({ ok: false, message: e }))}>
                        Öffnen
                      </button>
                      {/\.(mp4|m4v|webm|mkv|mov|ogv|mp3|m4a|aac|wav|flac|ogg|oga|opus|weba)$/i.test(d.filename) && (
                        <button
                          type="button"
                          className={small}
                          disabled={blocked}
                          onClick={() => {
                            setPos(null)
                            window.dispatchEvent(new CustomEvent('baerchen:play', { detail: d.path }))
                          }}
                        >
                          <Clapperboard className="size-3.5" /> Im Player
                        </button>
                      )}
                      {/\.pdf$/i.test(d.filename) && (
                        <button
                          type="button"
                          className={small}
                          disabled={blocked}
                          onClick={() => {
                            setPos(null)
                            window.dispatchEvent(new CustomEvent('baerchen:pdf', { detail: d.path }))
                          }}
                        >
                          <FileText className="size-3.5" /> Im PDF-Werkzeug
                        </button>
                      )}
                      {d.archive && (
                        <button type="button" className={small} disabled={blocked || busy} onClick={() => void run(api.archive.extract(d.id))}>
                          <PackageOpen className="size-3.5" /> Entpacken
                        </button>
                      )}
                      <button type="button" className={small} onClick={() => void api.downloads.show(d.id)}>
                        <FolderOpen className="size-3.5" /> Im Ordner
                      </button>
                      <button type="button" className={`${small} ml-auto text-fg-subtle hover:text-danger`} onClick={() => void api.downloads.remove(d.id).then(setList)} title="In den Papierkorb">
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>

          <div className="mt-1 border-t border-line px-1 pt-2">
            <div className="mb-1.5 flex items-center gap-1.5 px-1 text-xs font-semibold uppercase tracking-wide text-fg-subtle">
              <Archive className="size-3.5" /> Archiv-Werkzeug
            </div>
            <div className="grid grid-cols-2 gap-1">
              <button type="button" className={`${small} justify-center bg-surface-3`} disabled={busy} onClick={() => void run(api.archive.pickExtract())}>
                <PackageOpen className="size-3.5" /> Entpacken …
              </button>
              <button type="button" className={`${small} justify-center bg-surface-3`} disabled={busy} onClick={() => void run(api.archive.pickCreate('files', 'zip'))}>
                Dateien → .zip
              </button>
              <button type="button" className={`${small} justify-center bg-surface-3`} disabled={busy} onClick={() => void run(api.archive.pickCreate('files', '7z'))}>
                Dateien → .7z
              </button>
              <button type="button" className={`${small} justify-center bg-surface-3`} disabled={busy} onClick={() => void run(api.archive.pickCreate('folder', 'zip'))}>
                Ordner → .zip
              </button>
            </div>
            <p className="mt-1.5 px-1 text-[11px] text-fg-subtle">Entpackt .zip, .7z, .rar und .tar. Packen als .zip oder .7z (RAR kann nur WinRAR erstellen).</p>
            {busy && (
              <p className="mt-1.5 flex items-center gap-1.5 px-1 text-xs text-fg-muted">
                <LoaderCircle className="size-3.5 animate-spin" /> Arbeite …
              </p>
            )}
            {msg && <p className={`mt-1.5 break-all px-1 text-xs ${msg.ok ? 'text-ok' : 'text-danger'}`}>{msg.message}</p>}
          </div>
        </div>
      </Popover>
    </>
  )
}
