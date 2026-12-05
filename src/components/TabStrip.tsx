import { Clapperboard, FileText, Globe, HatGlasses, LoaderCircle, Monitor, Moon, Plus, Server, SquareTerminal, Settings, Volume2, VolumeX, X } from 'lucide-react'
import type { Tab } from '@/types'
import logo from '@/assets/logo.svg'

interface Props {
  tabs: Tab[]
  activeId: string
  onSelect: (id: string) => void
  onClose: (id: string) => void
  onNew: () => void
  onToggleMute: (id: string) => void
  onNewWindow: (incognito: boolean) => void
  incognito: boolean
}

function TabIcon({ tab }: { tab: Tab }) {
  if (tab.kind === 'settings') return <Settings className="size-4 shrink-0 text-accent" aria-hidden />
  if (tab.kind === 'pdf') return <FileText className="size-4 shrink-0 text-accent" aria-hidden />
  if (tab.kind === 'player') return <Clapperboard className="size-4 shrink-0 text-accent" aria-hidden />
  if (tab.kind === 'remote') return <Server className="size-4 shrink-0 text-accent" aria-hidden />
  if (tab.kind === 'ssh') return <SquareTerminal className="size-4 shrink-0 text-accent" aria-hidden />
  if (tab.kind === 'vnc') return <Monitor className="size-4 shrink-0 text-accent" aria-hidden />
  if (tab.sleeping && !tab.favicon) return <Moon className="size-4 shrink-0 text-fg-subtle" aria-hidden />
  if (tab.loading) return <LoaderCircle className="size-4 shrink-0 animate-spin text-fg-muted motion-reduce:animate-none" aria-hidden />
  if (tab.favicon) return <img src={tab.favicon} alt="" className="size-4 shrink-0 rounded-sm" draggable={false} />
  return <Globe className="size-4 shrink-0 text-fg-subtle" aria-hidden />
}

export function TabStrip({ tabs, activeId, onSelect, onClose, onNew, onToggleMute, onNewWindow, incognito }: Props) {
  return (
    <div
      className={`drag flex h-10 items-end gap-1 pl-2 pr-[150px] ${incognito ? 'bg-[#16121f]' : 'bg-surface-0'}`}
      role="tablist"
      aria-label="Tabs"
    >
      {/* kleines Logo bzw. Inkognito-Kennzeichen */}
      {incognito ? (
        <div className="mb-1.5 mr-1 flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-[#2a2140] px-2 text-xs font-semibold text-[#d9ccff]" title="Inkognito: Verlauf, Cookies und Logins werden beim Schließen gelöscht">
          <HatGlasses className="size-4" aria-hidden />
          Inkognito
        </div>
      ) : (
        <img src={logo} alt="" className="mb-2 mr-1 size-6 shrink-0" draggable={false} aria-hidden />
      )}
      <div className="flex min-w-0 shrink items-end gap-1 overflow-hidden">
        {tabs.map((tab) => {
          const active = tab.id === activeId
          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={active}
              tabIndex={0}
              title={tab.sleeping ? `${tab.title || tab.url} – schläft (spart Arbeitsspeicher)` : tab.title || tab.url}
              onMouseDown={(e) => {
                if (e.button === 1) {
                  e.preventDefault()
                  onClose(tab.id)
                } else if (e.button === 0) onSelect(tab.id)
              }}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onSelect(tab.id)}
              className={`no-drag group flex h-8 min-w-[72px] max-w-[220px] flex-1 cursor-default items-center gap-2 rounded-t-lg px-3 text-[13px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent ${
                active ? 'bg-surface-2 text-fg' : 'text-fg-muted hover:bg-surface-1 hover:text-fg'
              }`}
            >
              <TabIcon tab={tab} />
              <span className={`min-w-0 flex-1 truncate ${tab.sleeping ? 'opacity-55' : ''}`}>{tab.title || 'Neuer Tab'}</span>
              {(tab.audible || tab.muted) && (
                <button
                  type="button"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={() => onToggleMute(tab.id)}
                  className="grid size-5 shrink-0 place-items-center rounded text-fg-muted hover:bg-surface-4 hover:text-fg"
                  aria-label={tab.muted ? 'Ton einschalten' : 'Tab stummschalten'}
                  title={tab.muted ? 'Ton einschalten' : 'Tab stummschalten'}
                >
                  {tab.muted ? <VolumeX className="size-3.5" /> : <Volume2 className="size-3.5 text-accent" />}
                </button>
              )}
              <button
                type="button"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={() => onClose(tab.id)}
                className="grid size-5 shrink-0 place-items-center rounded text-fg-subtle opacity-70 hover:bg-surface-4 hover:text-fg group-hover:opacity-100"
                aria-label="Tab schließen"
                title="Tab schließen (Strg+W)"
              >
                <X className="size-3.5" />
              </button>
            </div>
          )
        })}
      </div>
      {/* Neuer Tab mit der Startseite – Shift+Klick öffnet ein Inkognito-Fenster */}
      <button
        type="button"
        onClick={(e) => (e.shiftKey ? onNewWindow(true) : onNew())}
        className="no-drag mb-1 grid size-8 shrink-0 place-items-center rounded-lg text-fg-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        aria-label="Neuer Tab (Shift+Klick: Inkognito-Fenster)"
        title="Neuer Tab (Strg+T) · Shift+Klick: Inkognito-Fenster (Strg+Shift+N)"
      >
        <Plus className="size-4" />
      </button>
      <div className="flex-1" />
    </div>
  )
}
