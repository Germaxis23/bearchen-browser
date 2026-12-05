import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Settings2 } from 'lucide-react'
import type { QuickLink } from '@shared/types'

/**
 * Knopf mit Auswahl beim Drüberfahren (Mail-Postfächer, Streaming-Dienste).
 * Klick öffnet den ersten Eintrag, Hover/Fokus zeigt alle.
 */

interface Props {
  label: string
  icon: ReactNode
  links: QuickLink[]
  onOpen: (url: string) => void
  onEdit: () => void
}

/** Farbiges Kürzel statt Favicon – lädt nichts von fremden Servern. */
function Badge({ name }: { name: string }) {
  let hash = 0
  for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) | 0
  const hue = Math.abs(hash) % 360
  return (
    <span className="grid size-7 shrink-0 place-items-center rounded-lg text-xs font-bold text-white" style={{ background: `hsl(${hue} 55% 38%)` }} aria-hidden>
      {name.replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2).toUpperCase() || '•'}
    </span>
  )
}

export function HoverMenu({ label, icon, links, onOpen, onEdit }: Props) {
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const show = (): void => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      const r = btn.current?.getBoundingClientRect()
      if (r) setPos({ left: Math.min(r.left - 8, window.innerWidth - 280), top: r.bottom + 4 })
    }, 120)
  }
  const hide = (delay = 220): void => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setPos(null), delay)
  }
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), [])

  const open = (url: string): void => {
    setPos(null)
    onOpen(url)
  }

  return (
    <div className="relative" onMouseEnter={show} onMouseLeave={() => hide()} onKeyDown={(e) => e.key === 'Escape' && setPos(null)}>
      <button
        ref={btn}
        type="button"
        title={label}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={!!pos}
        onFocus={show}
        onClick={() => links[0] && open(links[0].url)}
        className={`grid size-8 shrink-0 place-items-center rounded-lg transition-colors hover:bg-surface-3 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${pos ? 'bg-surface-3 text-fg' : 'text-fg-muted'}`}
      >
        {icon}
      </button>
      {pos && (
        <div
          role="menu"
          aria-label={label}
          style={pos}
          onMouseEnter={show}
          onMouseLeave={() => hide()}
          className="anim-rise fixed z-50 w-64 rounded-xl bg-surface-2/95 p-1.5 text-sm text-fg shadow-2xl ring-1 ring-white/10 backdrop-blur-xl [animation-duration:0.18s]"
        >
          <div className="px-2 pb-1 pt-0.5 text-xs font-semibold uppercase tracking-wide text-fg-subtle">{label}</div>
          {links.length === 0 && <p className="px-2 py-2 text-fg-muted">Noch nichts eingetragen.</p>}
          {links.map((l) => (
            <button
              key={l.name + l.url}
              type="button"
              role="menuitem"
              onClick={() => open(l.url)}
              onBlur={(e) => !e.currentTarget.closest('[role=menu]')?.contains(e.relatedTarget as Node) && hide(0)}
              className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-surface-3 focus-visible:bg-surface-3 focus-visible:outline-none"
            >
              <Badge name={l.name} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{l.name}</span>
                <span className="block truncate text-xs text-fg-subtle">{l.url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}</span>
              </span>
            </button>
          ))}
          <div className="mt-1 border-t border-line pt-1">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setPos(null)
                onEdit()
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-fg-muted hover:bg-surface-3 hover:text-fg"
            >
              <Settings2 className="size-4" /> Bearbeiten …
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
