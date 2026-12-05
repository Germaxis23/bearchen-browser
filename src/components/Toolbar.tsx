import { forwardRef, useEffect, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  HardDrive,
  House,
  Lock,
  Mail,
  MapPinned,
  Moon,
  RotateCw,
  Search,
  Clapperboard,
  FileText,
  Server,
  Settings,
  Shield,
  ShieldOff,
  Sparkles,
  Sun,
  TvMinimalPlay,
  X
} from 'lucide-react'
import type { AdblockStatus, AiApp, MapsProvider, MediaFx, QuickLink } from '@shared/types'
import type { Tab } from '@/types'
import { displayUrl, hostOf } from '@/lib/url'
import { MenuItem, Popover } from './Popover'
import { DownloadsMenu } from './DownloadsMenu'
import { HoverMenu } from './HoverMenu'
import { MediaMenu } from './MediaMenu'

interface Props {
  tab: Tab | undefined
  mapsProvider: MapsProvider
  webDarkMode: boolean
  onToggleDark: () => void
  adblock: AdblockStatus | null
  onNavigate: (input: string) => void
  onBack: () => void
  onForward: () => void
  onReload: () => void
  onStop: () => void
  onHome: () => void
  onOpenUrl: (url: string) => void
  onMaps: () => void
  onMapsProvider: (p: MapsProvider) => void
  onLaunchAi: (app: AiApp, forceTab: boolean) => void
  onOpenSettings: (section?: 'adblock' | 'quicklinks') => void
  onOpenRemote: () => void
  onOpenPlayer: () => void
  onOpenPdf: () => void
  mediaFx: MediaFx
  onMediaFx: (fx: MediaFx) => void
  mailLinks: QuickLink[]
  mediaLinks: QuickLink[]
  onAdblockToggle: (enabled: boolean) => void
  onWhitelistToggle: (host: string) => void
}

function IconButton({
  label,
  onClick,
  disabled,
  children,
  active
}: {
  label: string
  onClick: () => void
  disabled?: boolean
  children: ReactNode
  active?: boolean
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={`grid size-8 shrink-0 place-items-center rounded-lg transition-colors hover:bg-surface-3 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:pointer-events-none disabled:opacity-35 ${
        active ? 'text-accent' : 'text-fg-muted'
      }`}
    >
      {children}
    </button>
  )
}

export const Toolbar = forwardRef<HTMLInputElement, Props>(function Toolbar(props, inputRef) {
  const { tab, mapsProvider, adblock } = props
  const [text, setText] = useState('')
  const [editing, setEditing] = useState(false)
  const [shieldMenu, setShieldMenu] = useState<{ x: number; y: number } | null>(null)
  const [aiMenu, setAiMenu] = useState<{ app: AiApp; x: number; y: number } | null>(null)

  const currentUrl =
    tab?.kind === 'settings'
      ? 'bärchen://einstellungen'
      : tab?.kind === 'remote'
        ? 'bärchen://fernzugriff'
        : tab?.kind === 'player'
          ? 'bärchen://player'
        : tab?.kind === 'pdf'
          ? tab.pdf?.path ?? 'bärchen://pdf'
        : tab?.remote
          ? `${tab.kind}://${tab.remote.username ? `${tab.remote.username}@` : ''}${tab.remote.host}:${tab.remote.port}`
          : displayUrl(tab?.url ?? '')
  useEffect(() => {
    if (!editing) setText(currentUrl)
  }, [currentUrl, editing])

  const host = tab?.kind === 'web' ? hostOf(tab.url) : ''
  const whitelisted = !!host && !!adblock?.whitelist.some((d) => host === d || host.endsWith(`.${d}`))
  const shieldActive = !!adblock?.enabled && !whitelisted
  const secure = tab?.url.startsWith('https://')

  return (
    <div className="flex h-11 items-center gap-1 border-b border-line bg-surface-2 px-2">
      <IconButton label="Zurück (Alt+←)" onClick={props.onBack} disabled={!tab?.canGoBack}>
        <ArrowLeft className="size-4" />
      </IconButton>
      <IconButton label="Vorwärts (Alt+→)" onClick={props.onForward} disabled={!tab?.canGoForward}>
        <ArrowRight className="size-4" />
      </IconButton>
      {tab?.loading ? (
        <IconButton label="Laden abbrechen" onClick={props.onStop}>
          <X className="size-4" />
        </IconButton>
      ) : (
        <IconButton label="Neu laden (F5)" onClick={props.onReload} disabled={tab?.kind !== 'web'}>
          <RotateCw className="size-4" />
        </IconButton>
      )}
      <IconButton label="Startseite" onClick={props.onHome}>
        <House className="size-4" />
      </IconButton>

      {/* Adresszeile */}
      <form
        className="mx-1 flex h-8 min-w-0 flex-1 items-center gap-2 rounded-full bg-surface-1 px-3 ring-1 ring-line focus-within:ring-2 focus-within:ring-accent"
        onSubmit={(e) => {
          e.preventDefault()
          setEditing(false)
          props.onNavigate(text)
          ;(document.activeElement as HTMLElement | null)?.blur()
        }}
      >
        {secure ? (
          <Lock className="size-3.5 shrink-0 text-fg-subtle" aria-label="Sichere Verbindung" />
        ) : (
          <Search className="size-3.5 shrink-0 text-fg-subtle" aria-hidden />
        )}
        <input
          ref={inputRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onFocus={(e) => {
            setEditing(true)
            e.target.select()
          }}
          onBlur={() => setEditing(false)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setText(currentUrl)
              e.currentTarget.blur()
            }
          }}
          spellCheck={false}
          autoComplete="off"
          aria-label="Adresse oder Suchbegriff"
          placeholder="Mit Google suchen oder Adresse eingeben"
          className="h-full min-w-0 flex-1 bg-transparent text-[13.5px] text-fg placeholder:text-fg-subtle focus:outline-none"
        />
      </form>

      {/* Werbeblocker */}
      <button
        type="button"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          setShieldMenu(shieldMenu ? null : { x: r.right, y: r.bottom + 6 })
        }}
        className={`flex h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-semibold tabular-nums hover:bg-surface-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
          shieldActive ? 'text-accent' : 'text-fg-subtle'
        }`}
        title="Werbe- & Tracker-Blocker"
        aria-label={`Werbeblocker, ${tab?.blocked ?? 0} blockiert`}
      >
        {shieldActive ? <Shield className="size-4" /> : <ShieldOff className="size-4" />}
        <span className="min-w-[1.5ch] text-left">{shieldActive ? (tab?.blocked ?? 0) : 'Aus'}</span>
      </button>

      <IconButton
        label={props.webDarkMode ? 'Dark Mode für Webseiten ausschalten' : 'Dark Mode für Webseiten einschalten'}
        onClick={props.onToggleDark}
        active={props.webDarkMode}
      >
        {props.webDarkMode ? <Moon className="size-4" /> : <Sun className="size-4" />}
      </IconButton>

      <div className="mx-1 h-5 w-px bg-line" aria-hidden />

      {/* Google-Dienste */}
      <IconButton label="Google Suche" onClick={() => props.onOpenUrl('https://www.google.com')}>
        <Search className="size-4" />
      </IconButton>
      <HoverMenu label="Mail" icon={<Mail className="size-4" />} links={props.mailLinks} onOpen={props.onOpenUrl} onEdit={() => props.onOpenSettings('quicklinks')} />
      <HoverMenu label="Medien & Streaming" icon={<TvMinimalPlay className="size-4" />} links={props.mediaLinks} onOpen={props.onOpenUrl} onEdit={() => props.onOpenSettings('quicklinks')} />
      <IconButton label="Google Drive" onClick={() => props.onOpenUrl('https://drive.google.com')}>
        <HardDrive className="size-4" />
      </IconButton>

      {/* Maps + Umschalter */}
      <div className="ml-1 flex h-8 shrink-0 items-center rounded-lg bg-surface-1 ring-1 ring-line">
        <IconButton label={mapsProvider === 'apple' ? 'Apple Maps öffnen' : 'Google Maps öffnen'} onClick={props.onMaps}>
          <MapPinned className="size-4" />
        </IconButton>
        <div className="flex h-6 items-center rounded-md bg-surface-0 p-0.5 text-[11px] font-semibold" role="radiogroup" aria-label="Kartendienst">
          {(['google', 'apple'] as const).map((p) => (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={mapsProvider === p}
              onClick={() => props.onMapsProvider(p)}
              className={`h-5 rounded px-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                mapsProvider === p ? 'bg-surface-3 text-fg' : 'text-fg-subtle hover:text-fg'
              }`}
              title={p === 'google' ? 'Karten über Google Maps' : 'Karten über Apple Maps'}
            >
              {p === 'google' ? 'Google' : 'Apple'}
            </button>
          ))}
        </div>
        <span className="w-1" />
      </div>

      <div className="mx-1 h-5 w-px bg-line" aria-hidden />

      {/* KI-Launcher */}
      {(
        [
          ['claude', 'Claude', Sparkles],
          ['gemini', 'Gemini', Bot]
        ] as const
      ).map(([app, label, Icon]) => (
        <button
          key={app}
          type="button"
          onClick={() => props.onLaunchAi(app, false)}
          onContextMenu={(e) => {
            e.preventDefault()
            setAiMenu({ app, x: e.clientX, y: e.clientY })
          }}
          className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium text-fg-muted hover:bg-surface-3 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          title={`${label} starten (Rechtsklick: im Tab öffnen)`}
        >
          <Icon className={`size-4 ${app === 'claude' ? 'text-[#d97757]' : 'text-[#7aa2ff]'}`} />
          <span className="hidden lg:inline">{label}</span>
        </button>
      ))}

      <MediaMenu tab={tab} fx={props.mediaFx} onFx={props.onMediaFx} />
      <IconButton label="Medienplayer (lokale Dateien)" onClick={props.onOpenPlayer}>
        <Clapperboard className="size-4" />
      </IconButton>
      <IconButton label="PDF-Werkzeug (lesen, ausfüllen, unterschreiben)" onClick={props.onOpenPdf}>
        <FileText className="size-4" />
      </IconButton>
      <IconButton label="Fernzugriff (SSH, Remote Desktop)" onClick={props.onOpenRemote}>
        <Server className="size-4" />
      </IconButton>
      <DownloadsMenu />
      <IconButton label="Einstellungen" onClick={() => props.onOpenSettings()}>
        <Settings className="size-4" />
      </IconButton>

      <Popover
        open={!!shieldMenu}
        onClose={() => setShieldMenu(null)}
        x={shieldMenu?.x ?? 0}
        y={shieldMenu?.y ?? 0}
        align="right"
        label="Werbeblocker"
      >
        <div className="px-3 pb-2 pt-1.5">
          <div className="text-xs uppercase tracking-wide text-fg-subtle">Werbe- & Tracker-Blocker</div>
          <div className="mt-1 text-2xl font-bold tabular-nums">{tab?.blocked ?? 0}</div>
          <div className="text-xs text-fg-muted">blockierte Anfragen in diesem Tab</div>
          <div className="mt-1 text-xs text-fg-subtle">{adblock?.totalRules.toLocaleString('de-DE') ?? 0} Filterregeln aktiv</div>
        </div>
        <MenuItem onClick={() => props.onAdblockToggle(!adblock?.enabled)}>
          {adblock?.enabled ? <ShieldOff className="size-4" /> : <Shield className="size-4" />}
          Blocker {adblock?.enabled ? 'überall ausschalten' : 'einschalten'}
        </MenuItem>
        <MenuItem disabled={!host} onClick={() => host && props.onWhitelistToggle(host)}>
          <Shield className="size-4" />
          {whitelisted ? `Auf ${host} wieder blockieren` : host ? `Auf ${host} erlauben` : 'Keine Webseite geöffnet'}
        </MenuItem>
        <MenuItem
          onClick={() => {
            setShieldMenu(null)
            props.onOpenSettings('adblock')
          }}
        >
          <Settings className="size-4" />
          Filterlisten & Ausnahmen
        </MenuItem>
      </Popover>

      <Popover open={!!aiMenu} onClose={() => setAiMenu(null)} x={aiMenu?.x ?? 0} y={aiMenu?.y ?? 0} label="KI-App öffnen">
        <MenuItem
          onClick={() => {
            if (aiMenu) props.onLaunchAi(aiMenu.app, false)
            setAiMenu(null)
          }}
        >
          Desktop-App starten
        </MenuItem>
        <MenuItem
          onClick={() => {
            if (aiMenu) props.onLaunchAi(aiMenu.app, true)
            setAiMenu(null)
          }}
        >
          Im Tab öffnen
        </MenuItem>
      </Popover>
    </div>
  )
})
