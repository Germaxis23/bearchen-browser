import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Bot, Download, Headphones, KeyRound, ShieldCheck, TvMinimalPlay, FolderPlus, Info, Palette, Puzzle, RefreshCw, Settings, Shield, Trash2, X } from 'lucide-react'
import type { AdblockStatus, AiApp, AiAppStatus, ExtensionEntry, Settings as SettingsT, UpdateState } from '@shared/types'
import type { SettingsSection } from '@/types'
import { ThemesSection } from './ThemesSection'
import { InfoSection } from './InfoSection'
import { PasswordsSection } from './PasswordsSection'
import { SecuritySection } from './SecuritySection'
import { QuickLinksSection } from './QuickLinksSection'
import { DevicesSection } from './DevicesSection'

interface Props {
  settings: SettingsT
  adblock: AdblockStatus | null
  update: UpdateState
  section: SettingsSection
  onSection: (s: SettingsSection) => void
  onChange: (patch: Partial<SettingsT>) => void
  onOpenInProfile: (profile: string) => void
  onOpenUrl: (url: string) => void
}

const SECTIONS: { id: SettingsSection; label: string; icon: typeof Settings }[] = [
  { id: 'general', label: 'Allgemein', icon: Settings },
  { id: 'quicklinks', label: 'Mail & Medien', icon: TvMinimalPlay },
  { id: 'devices', label: 'Audio & Kamera', icon: Headphones },
  { id: 'themes', label: 'Design & Themes', icon: Palette },
  { id: 'adblock', label: 'Werbeblocker', icon: Shield },
  { id: 'security', label: 'Sicherheit', icon: ShieldCheck },
  { id: 'extensions', label: 'Erweiterungen', icon: Puzzle },
  { id: 'ai', label: 'KI-Apps', icon: Bot },
  { id: 'passwords', label: 'Passwörter', icon: KeyRound },
  { id: 'updates', label: 'Updates', icon: Download },
  { id: 'info', label: 'Info', icon: Info }
]

function Card({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="rounded-2xl bg-surface-1 p-5 ring-1 ring-line">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold">{title}</h2>
        {actions}
      </div>
      <div className="space-y-4">{children}</div>
    </section>
  )
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
        checked ? 'bg-accent' : 'bg-surface-4'
      }`}
    >
      <span className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition-all ${checked ? 'left-[22px]' : 'left-0.5'}`} />
    </button>
  )
}

function Button({
  children,
  onClick,
  variant = 'secondary',
  disabled,
  submit
}: {
  children: ReactNode
  onClick?: () => void
  variant?: 'primary' | 'secondary' | 'danger'
  disabled?: boolean
  submit?: boolean
}) {
  const styles = {
    primary: 'bg-accent text-surface-0 hover:bg-accent-strong',
    secondary: 'bg-surface-3 text-fg hover:bg-surface-4',
    danger: 'bg-surface-3 text-danger hover:bg-danger/20'
  }[variant]
  return (
    <button
      type={submit ? 'submit' : 'button'}
      onClick={onClick}
      disabled={disabled}
      className={`flex h-9 items-center gap-2 rounded-lg px-3.5 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-50 ${styles}`}
    >
      {children}
    </button>
  )
}

const inputCls =
  'h-9 w-full rounded-lg bg-surface-0 px-3 text-sm text-fg ring-1 ring-line placeholder:text-fg-subtle focus:outline-none focus:ring-2 focus:ring-accent'

function formatDate(ms: number | null): string {
  return ms ? new Date(ms).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : 'noch nie'
}

// ---------------------------------------------------------------------------

function GeneralSection({ settings, onChange, onOpenInProfile }: Pick<Props, 'settings' | 'onChange' | 'onOpenInProfile'>) {
  const [homepage, setHomepage] = useState(settings.homepage)
  const [newProfile, setNewProfile] = useState('')
  return (
    <>
      <Card title="Start & Suche">
        <label className="block text-sm text-fg-muted">
          Startseite
          <div className="mt-1.5 flex gap-2">
            <input className={inputCls} value={homepage} onChange={(e) => setHomepage(e.target.value)} />
            <Button onClick={() => onChange({ homepage: homepage.trim() || 'https://www.google.com' })}>Speichern</Button>
          </div>
        </label>
        <p className="text-sm text-fg-muted">
          Suchbegriffe in der Adresszeile gehen an Google. Beginnt eine Eingabe mit <code className="text-fg">karte</code>,{' '}
          <code className="text-fg">maps</code> oder <code className="text-fg">route</code>, wird der gewählte Kartendienst genutzt.
        </p>
      </Card>
      <Card
        title="Dark Mode für Webseiten"
        actions={<Toggle label="Dark Mode für Webseiten" checked={settings.webDarkMode} onChange={(v) => onChange({ webDarkMode: v })} />}
      >
        <p className="text-sm text-fg-muted">
          Seiten mit eigenem dunklen Design (Google, YouTube, Wikipedia …) wechseln in ihr echtes Dark-Theme. Seiten ohne dunkles Design werden
          automatisch abgedunkelt; Bilder und Videos behalten ihre Farben. Schnellschalter: Mond-Symbol in der Leiste.
        </p>
      </Card>
      <Card title="Kartendienst">
        <div className="flex gap-2" role="radiogroup" aria-label="Kartendienst">
          {(['google', 'apple'] as const).map((p) => (
            <Button key={p} variant={settings.mapsProvider === p ? 'primary' : 'secondary'} onClick={() => onChange({ mapsProvider: p })}>
              {p === 'google' ? 'Google Maps' : 'Apple Maps'}
            </Button>
          ))}
        </div>
      </Card>
      <Card title="Profile (getrennte Sitzungen)">
        <p className="text-sm text-fg-muted">
          Jedes Profil hat eigene Cookies, Logins und Verläufe – z. B. für ein zweites Google-Konto. Neue Tabs öffnen im aktiven Profil.
        </p>
        <ul className="space-y-2">
          {settings.profiles.map((p) => (
            <li key={p} className="flex items-center gap-3 rounded-lg bg-surface-0 px-3 py-2 ring-1 ring-line">
              <span className="flex-1 text-sm font-medium">{p === 'main' ? 'Standard' : p}</span>
              {settings.activeProfile === p ? (
                <span className="text-xs font-semibold text-accent">aktiv</span>
              ) : (
                <Button onClick={() => onChange({ activeProfile: p })}>Aktivieren</Button>
              )}
              <Button onClick={() => onOpenInProfile(p)}>Tab öffnen</Button>
              {p !== 'main' && (
                <Button
                  variant="danger"
                  onClick={() =>
                    onChange({
                      profiles: settings.profiles.filter((x) => x !== p),
                      activeProfile: settings.activeProfile === p ? 'main' : settings.activeProfile
                    })
                  }
                >
                  <Trash2 className="size-4" />
                </Button>
              )}
            </li>
          ))}
        </ul>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            const name = newProfile.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '')
            if (name && !settings.profiles.includes(name)) onChange({ profiles: [...settings.profiles, name] })
            setNewProfile('')
          }}
        >
          <input className={inputCls} placeholder="Neues Profil (a–z, 0–9, -, _)" value={newProfile} onChange={(e) => setNewProfile(e.target.value)} />
          <Button submit>Hinzufügen</Button>
        </form>
      </Card>
    </>
  )
}

function AdblockSection({ settings, adblock, onChange }: Pick<Props, 'settings' | 'adblock' | 'onChange'>) {
  const [domain, setDomain] = useState('')
  const api = window.browser.adblock
  return (
    <>
      <Card
        title="Werbe- & Tracker-Blocker"
        actions={<Toggle label="Blocker aktiv" checked={!!adblock?.enabled} onChange={(v) => void api.setEnabled(v)} />}
      >
        <p className="text-sm text-fg-muted">
          Blockiert Werbung und Tracker direkt auf Netzwerkebene, ohne Skripte in Webseiten einzuschleusen. Filterlisten werden lokal gespeichert und
          alle 4 Tage aktualisiert.
        </p>
        <div className="text-sm">
          <span className="font-semibold tabular-nums">{adblock?.totalRules.toLocaleString('de-DE') ?? 0}</span>{' '}
          <span className="text-fg-muted">Regeln geladen</span>
        </div>
      </Card>
      <Card
        title="Filterlisten"
        actions={
          <Button onClick={() => void api.refreshLists()} disabled={adblock?.loading}>
            <RefreshCw className={`size-4 ${adblock?.loading ? 'animate-spin motion-reduce:animate-none' : ''}`} />
            Jetzt aktualisieren
          </Button>
        }
      >
        <ul className="space-y-2">
          {settings.filterLists.map((list) => {
            const st = adblock?.lists.find((l) => l.id === list.id)
            return (
              <li key={list.id} className="flex items-center gap-3 rounded-lg bg-surface-0 px-3 py-2.5 ring-1 ring-line">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">{list.name}</div>
                  <div className="truncate text-xs text-fg-subtle">
                    {st?.rules.toLocaleString('de-DE') ?? 0} Regeln · Stand {formatDate(st?.updatedAt ?? null)}
                    {st?.error && <span className="text-danger"> · Fehler: {st.error}</span>}
                  </div>
                </div>
                <Toggle
                  label={`${list.name} aktiv`}
                  checked={list.enabled}
                  onChange={(v) => onChange({ filterLists: settings.filterLists.map((l) => (l.id === list.id ? { ...l, enabled: v } : l)) })}
                />
              </li>
            )
          })}
        </ul>
      </Card>
      <Card title="Ausnahmen (Whitelist)">
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            const d = domain.trim().replace(/^https?:\/\//, '').split('/')[0]
            if (d && !adblock?.whitelist.includes(d)) void api.toggleWhitelist(d)
            setDomain('')
          }}
        >
          <input className={inputCls} placeholder="z. B. beispiel.de" value={domain} onChange={(e) => setDomain(e.target.value)} />
          <Button submit>Hinzufügen</Button>
        </form>
        {adblock?.whitelist.length ? (
          <ul className="flex flex-wrap gap-2">
            {adblock.whitelist.map((d) => (
              <li key={d} className="flex items-center gap-1 rounded-full bg-surface-0 py-1 pl-3 pr-1 text-sm ring-1 ring-line">
                {d}
                <button
                  type="button"
                  onClick={() => void api.toggleWhitelist(d)}
                  className="grid size-6 place-items-center rounded-full text-fg-muted hover:bg-surface-3"
                  aria-label={`${d} entfernen`}
                >
                  <X className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-fg-subtle">Keine Ausnahmen.</p>
        )}
      </Card>
    </>
  )
}

function ExtensionsSection() {
  const [list, setList] = useState<ExtensionEntry[]>([])
  const api = window.browser.extensions
  useEffect(() => {
    void api.list().then(setList)
  }, [api])
  return (
    <Card
      title="Erweiterungen"
      actions={
        <Button variant="primary" onClick={() => void api.add().then(setList)}>
          <FolderPlus className="size-4" />
          Entpackte Erweiterung laden
        </Button>
      }
    >
      <p className="text-sm text-fg-muted">
        Wähle einen Ordner mit einer entpackten Chrome-Erweiterung (enthält eine <code className="text-fg">manifest.json</code>). Aktive Erweiterungen
        werden bei jedem Start automatisch geladen. Electron unterstützt nicht alle Chrome-APIs – manche Erweiterungen funktionieren nur teilweise.
      </p>
      {list.length === 0 ? (
        <p className="rounded-lg bg-surface-0 p-4 text-center text-sm text-fg-subtle ring-1 ring-line">Noch keine Erweiterungen hinzugefügt.</p>
      ) : (
        <ul className="space-y-2">
          {list.map((ext) => (
            <li key={ext.path} className="flex items-center gap-3 rounded-lg bg-surface-0 px-3 py-2.5 ring-1 ring-line">
              <Puzzle className="size-5 shrink-0 text-fg-subtle" />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium">
                  {ext.name} <span className="text-xs font-normal text-fg-subtle">v{ext.version}</span>
                </div>
                <div className="truncate text-xs text-fg-subtle" title={ext.path}>
                  {ext.path}
                </div>
                {ext.error && <div className="text-xs text-danger">{ext.error}</div>}
              </div>
              <Toggle label={`${ext.name} aktiv`} checked={ext.enabled} onChange={(v) => void api.setEnabled(ext.path, v).then(setList)} />
              <Button variant="danger" onClick={() => void api.remove(ext.path).then(setList)}>
                <Trash2 className="size-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

function AiSection({ settings, onChange }: Pick<Props, 'settings' | 'onChange'>) {
  const [status, setStatus] = useState<AiAppStatus[]>([])
  const refresh = useCallback(() => void window.browser.launcher.status().then(setStatus), [])
  useEffect(refresh, [refresh, settings.claudeExePath, settings.geminiExePath])

  const apps: { app: AiApp; label: string; key: 'claudeExePath' | 'geminiExePath' }[] = [
    { app: 'claude', label: 'Claude', key: 'claudeExePath' },
    { app: 'gemini', label: 'Gemini', key: 'geminiExePath' }
  ]
  return (
    <Card title="KI-Desktop-Apps">
      <p className="text-sm text-fg-muted">
        Die Buttons „Claude“ und „Gemini“ starten die installierte Desktop-App. Ist keine gefunden, öffnet sich die Web-Version in einem neuen Tab
        (Rechtsklick auf den Button: immer im Tab öffnen).
      </p>
      {apps.map(({ app, label, key }) => {
        const st = status.find((s) => s.app === app)
        return (
          <div key={app} className="rounded-lg bg-surface-0 p-3 ring-1 ring-line">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-sm font-medium">{label}</span>
              <span className={`text-xs font-semibold ${st?.installed ? 'text-ok' : 'text-fg-subtle'}`}>
                {st?.installed ? 'Installiert' : 'Nicht gefunden → Web-Version'}
              </span>
            </div>
            {st?.exePath && <div className="mb-2 truncate text-xs text-fg-subtle">{st.exePath}</div>}
            <div className="flex gap-2">
              <input
                className={inputCls}
                placeholder="Eigener Pfad zur .exe (optional)"
                value={settings[key]}
                onChange={(e) => onChange({ [key]: e.target.value })}
              />
              <Button onClick={() => void window.browser.launcher.pickExe(app).then(refresh)}>Durchsuchen…</Button>
            </div>
          </div>
        )
      })}
    </Card>
  )
}

function UpdatesSection({ update }: { update: UpdateState }) {
  const text: Record<UpdateState['status'], string> = {
    disabled: 'Automatische Updates sind nur in der installierten Version aktiv (nicht im Entwicklungsmodus).',
    idle: 'Bereit.',
    checking: 'Suche nach Updates …',
    available: `Version ${update.version} gefunden – wird heruntergeladen.`,
    'not-available': 'Du nutzt die neueste Version.',
    downloading: `Lade Update … ${update.percent ?? 0} %`,
    downloaded: `Version ${update.version} ist bereit.`,
    error: `Fehler: ${update.error}`
  }
  return (
    <Card
      title="Updates"
      actions={
        <Button onClick={() => void window.browser.updater.check()} disabled={update.status === 'disabled' || update.status === 'checking'}>
          <RefreshCw className="size-4" />
          Nach Updates suchen
        </Button>
      }
    >
      <p className="text-sm text-fg-muted">{text[update.status]}</p>
      {update.status === 'downloaded' && (
        <Button variant="primary" onClick={() => void window.browser.updater.install()}>
          Update installieren & neu starten
        </Button>
      )}
      <p className="flex items-center gap-2 text-xs text-fg-subtle">
        <Info className="size-3.5" /> Updates kommen aus den GitHub-Releases von Germaxis23/bearchen-browser.
      </p>
    </Card>
  )
}

export function SettingsPage(props: Props) {
  return (
    <div className="absolute inset-0 z-20 flex overflow-hidden bg-surface-0 text-fg">
      <nav className="w-56 shrink-0 border-r border-line bg-surface-1 p-3" aria-label="Einstellungsbereiche">
        <h1 className="px-3 pb-3 pt-1 text-lg font-bold">Einstellungen</h1>
        {SECTIONS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => props.onSection(id)}
            aria-current={props.section === id ? 'page' : undefined}
            className={`mb-0.5 flex h-10 w-full items-center gap-3 rounded-lg px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
              props.section === id ? 'bg-surface-3 font-semibold text-fg' : 'text-fg-muted hover:bg-surface-2 hover:text-fg'
            }`}
          >
            <Icon className={`size-4 ${props.section === id ? 'text-accent' : ''}`} />
            {label}
          </button>
        ))}
      </nav>
      <main className="min-w-0 flex-1 overflow-y-auto p-6 md:p-8">
        <div className="mx-auto max-w-3xl space-y-5">
          {props.section === 'general' && <GeneralSection settings={props.settings} onChange={props.onChange} onOpenInProfile={props.onOpenInProfile} />}
          {props.section === 'devices' && <DevicesSection settings={props.settings} onChange={props.onChange} />}
          {props.section === 'quicklinks' && <QuickLinksSection settings={props.settings} onChange={props.onChange} />}
          {props.section === 'themes' && <ThemesSection onOpenUrl={props.onOpenUrl} />}
          {props.section === 'adblock' && <AdblockSection settings={props.settings} adblock={props.adblock} onChange={props.onChange} />}
          {props.section === 'security' && <SecuritySection settings={props.settings} onChange={props.onChange} />}
          {props.section === 'extensions' && <ExtensionsSection />}
          {props.section === 'ai' && <AiSection settings={props.settings} onChange={props.onChange} />}
          {props.section === 'updates' && <UpdatesSection update={props.update} />}
          {props.section === 'passwords' && <PasswordsSection settings={props.settings} onChange={props.onChange} />}
          {props.section === 'info' && <InfoSection settings={props.settings} onChange={props.onChange} />}
        </div>
      </main>
    </div>
  )
}
