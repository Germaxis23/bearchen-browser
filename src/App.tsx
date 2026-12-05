import { useCallback, useEffect, useRef, useState } from 'react'
import type { WebviewTag } from 'electron'
import {
  DEFAULT_SETTINGS,
  partitionForProfile,
  type AdblockStatus,
  type AiApp,
  type OpenTabRequest,
  type PagePrompt,
  type PdfFile,
  type RemoteConnection,
  type Settings,
  type Shortcut,
  type UpdateState
} from '@shared/types'
import { SettingsPage } from '@/components/SettingsPage'
import { TabStrip } from '@/components/TabStrip'
import { Toolbar } from '@/components/Toolbar'
import { UpdateBanner } from '@/components/UpdateBanner'
import { WebViewPane } from '@/components/WebViewPane'
import { PromptBar } from '@/components/PromptBar'
import { PageProblem } from '@/components/PageProblem'
import { RemotePage } from '@/components/RemotePage'
import { PlayerTab, type PlayerItem } from '@/components/PlayerTab'
import { PdfTab } from '@/components/pdf/PdfTab'
import { initLocalMedia, localMedia } from '@/lib/localMedia'
import { SshTab } from '@/components/SshTab'
import { VncTab } from '@/components/VncTab'
import { WelcomeScreen } from '@/components/WelcomeScreen'
import { mapsHomeUrl, resolveInput } from '@/lib/url'
import type { SettingsSection, Tab } from '@/types'

const api = window.browser
/** Inkognito-Fenster: alle Tabs laufen in einer flüchtigen Session ohne Speicherung. */
const INCOGNITO = api.window.incognitoPartition
const START_URL = new URLSearchParams(location.search).get('url')
let seq = 0
const newId = (): string => `t${Date.now().toString(36)}${(seq++).toString(36)}`

function makeTab(url: string, partition: string, kind: Tab['kind'] = 'web'): Tab {
  return {
    id: newId(),
    kind,
    partition,
    initialUrl: url,
    url,
    title: kind === 'settings' ? 'Einstellungen' : kind === 'remote' ? 'Fernzugriff' : kind === 'player' ? 'Medienplayer' : kind === 'pdf' ? 'PDF' : '',
    loading: kind === 'web',
    audible: false,
    muted: false,
    canGoBack: false,
    canGoForward: false,
    blocked: 0
  }
}

export default function App() {
  const [settings, setSettings] = useState<Settings | null>(null)
  const [tabs, setTabs] = useState<Tab[]>([])
  const [activeId, setActiveId] = useState('')
  const [adblock, setAdblock] = useState<AdblockStatus | null>(null)
  const [update, setUpdate] = useState<UpdateState>({ status: 'idle' })
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('general')
  const [prompts, setPrompts] = useState<PagePrompt[]>([])

  const webviews = useRef(new Map<string, WebviewTag>())
  const closed = useRef<{ url: string; partition: string }[]>([])
  const addressRef = useRef<HTMLInputElement>(null)
  // aktuelle Werte für Event-Handler ohne Neu-Registrierung
  const stateRef = useRef({ tabs, activeId, settings })
  stateRef.current = { tabs, activeId, settings }

  const activeTab = tabs.find((t) => t.id === activeId)
  const activeWebview = (): WebviewTag | undefined => webviews.current.get(stateRef.current.activeId)

  // ---------------------------------------------------------------- Tabs
  const openTab = useCallback((url: string, opts: { background?: boolean; partition?: string } = {}) => {
    const s = stateRef.current.settings ?? DEFAULT_SETTINGS
    const tab = makeTab(url || s.homepage, INCOGNITO ?? opts.partition ?? partitionForProfile(s.activeProfile))
    setTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === stateRef.current.activeId)
      const next = [...prev]
      next.splice(idx < 0 ? next.length : idx + 1, 0, tab)
      return next
    })
    if (!opts.background) setActiveId(tab.id)
    return tab.id
  }, [])

  const openSettings = useCallback((section: SettingsSection = 'general') => {
    setSettingsSection(section)
    const existing = stateRef.current.tabs.find((t) => t.kind === 'settings')
    if (existing) return setActiveId(existing.id)
    const tab = makeTab('', 'persist:main', 'settings')
    setTabs((prev) => [...prev, tab])
    setActiveId(tab.id)
  }, [])

  // ---------------------------------------------------------------- Medienplayer
  const [playerIncoming, setPlayerIncoming] = useState<PlayerItem[]>([])
  const openPlayer = useCallback((items: PlayerItem[] = []) => {
    if (items.length) setPlayerIncoming(items)
    const existing = stateRef.current.tabs.find((t) => t.kind === 'player')
    if (existing) return setActiveId(existing.id)
    const tab = { ...makeTab('', 'persist:main', 'player'), loading: false }
    setTabs((prev) => [...prev, tab])
    setActiveId(tab.id)
  }, [])
  // ---------------------------------------------------------------- PDF-Werkzeug
  /** PDF im eigenen Tab öffnen; dieselbe Datei springt zum vorhandenen Tab. */
  const openPdf = useCallback((file: PdfFile | null = null) => {
    const existing = file ? stateRef.current.tabs.find((t) => t.kind === 'pdf' && t.pdf?.path === file.path) : null
    if (existing) return setActiveId(existing.id)
    const tab: Tab = { ...makeTab('', 'persist:main', 'pdf'), title: file?.name ?? 'PDF', pdf: file, loading: false }
    setTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === stateRef.current.activeId)
      const next = [...prev]
      next.splice(idx < 0 ? next.length : idx + 1, 0, tab)
      return next
    })
    setActiveId(tab.id)
  }, [])
  useEffect(() => {
    const off = api.pdf.onOpen((file) => openPdf(file))
    const onEvent = (e: Event): void => {
      void api.pdf.info((e as CustomEvent<string>).detail).then((file) => file && openPdf(file))
    }
    window.addEventListener('baerchen:pdf', onEvent)
    return () => {
      off()
      window.removeEventListener('baerchen:pdf', onEvent)
    }
  }, [openPdf])

  // „Im Player öffnen“ aus dem Download-Menü
  useEffect(() => {
    const onPlay = (e: Event): void => {
      void api.media.fileUrl((e as CustomEvent<string>).detail).then((item) => item && openPlayer([item]))
    }
    window.addEventListener('baerchen:play', onPlay)
    return () => window.removeEventListener('baerchen:play', onPlay)
  }, [openPlayer])

  // Geräte und Klang/Bild auch für die Oberfläche selbst (Player-Tab)
  const mediaReady = useRef(false)
  useEffect(() => {
    if (!settings) return
    if (!mediaReady.current) {
      initLocalMedia(settings.mediaDevices, settings.mediaFx)
      mediaReady.current = true
    } else {
      localMedia({ type: 'devices', prefs: settings.mediaDevices })
      localMedia({ type: 'fx', fx: settings.mediaFx })
    }
  }, [settings?.mediaDevices, settings?.mediaFx])

  // ---------------------------------------------------------------- Fernzugriff
  const openRemote = useCallback(() => {
    const existing = stateRef.current.tabs.find((t) => t.kind === 'remote')
    if (existing) return setActiveId(existing.id)
    const tab = makeTab('', 'persist:main', 'remote')
    setTabs((prev) => [...prev, tab])
    setActiveId(tab.id)
  }, [])

  /** SSH-Konsole bzw. VNC-Desktop als eigener Tab (mehrere gleichzeitig möglich). */
  const openSession = useCallback((conn: RemoteConnection) => {
    const tab: Tab = { ...makeTab('', 'persist:main', conn.type === 'vnc' ? 'vnc' : 'ssh'), title: conn.name, remote: conn, loading: false }
    setTabs((prev) => [...prev, tab])
    setActiveId(tab.id)
  }, [])

  const closeTab = useCallback((id: string) => {
    const { tabs: current, activeId: active } = stateRef.current
    const idx = current.findIndex((t) => t.id === id)
    if (idx < 0) return
    const tab = current[idx]
    if (tab.kind === 'pdf' && tab.dirty && !window.confirm(`„${tab.title}“ hat ungespeicherte Änderungen. Trotzdem schließen?`)) return
    if (tab.kind === 'web') closed.current.push({ url: tab.url, partition: tab.partition })
    const rest = current.filter((t) => t.id !== id)
    if (rest.length === 0) {
      const s = stateRef.current.settings ?? DEFAULT_SETTINGS
      const fresh = makeTab(s.homepage, INCOGNITO ?? partitionForProfile(s.activeProfile))
      setTabs([fresh])
      setActiveId(fresh.id)
      return
    }
    setTabs(rest)
    if (active === id) setActiveId(rest[Math.min(idx, rest.length - 1)].id)
  }, [])

  const updateTab = useCallback((id: string, patch: Partial<Tab>) => {
    setTabs((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)))
  }, [])

  const registerWebview = useCallback((id: string, el: WebviewTag | null) => {
    if (el) webviews.current.set(id, el)
    else webviews.current.delete(id)
  }, [])

  const navigateActive = useCallback(
    (url: string) => {
      if (!url) return
      const { tabs: current, activeId: active } = stateRef.current
      const tab = current.find((t) => t.id === active)
      const wv = webviews.current.get(active)
      if (!tab || tab.kind !== 'web' || !wv) return openTab(url)
      updateTab(active, { url })
      void wv.loadURL(url).catch(() => undefined)
    },
    [openTab, updateTab]
  )

  // ---------------------------------------------------------------- Init
  useEffect(() => {
    void api.settings.get().then((s) => {
      setSettings(s)
      const first = makeTab(START_URL && /^https?:/i.test(START_URL) ? START_URL : s.homepage, INCOGNITO ?? partitionForProfile(s.activeProfile))
      setTabs([first])
      setActiveId(first.id)
    })
    void api.adblock.getStatus().then(setAdblock)
    void api.updater.getState().then(setUpdate)

    const offs = [
      api.settings.onChanged(setSettings),
      api.adblock.onStatus(setAdblock),
      api.updater.onState(setUpdate),
      api.adblock.onBlocked(({ webContentsId, count }) =>
        setTabs((prev) => prev.map((t) => (t.webContentsId === webContentsId ? { ...t, blocked: count } : t)))
      ),
      // pro Seite und Art höchstens ein Hinweis (neuer ersetzt alten)
      api.prompts.onShow((p) => setPrompts((prev) => [...prev.filter((x) => !(x.webContentsId === p.webContentsId && x.kind === p.kind)), p])),
      api.prompts.onClear(({ webContentsId, kind }) => setPrompts((prev) => prev.filter((x) => !(x.webContentsId === webContentsId && x.kind === kind)))),
      api.tabs.onOpen((req: OpenTabRequest) => openTab(req.url, { background: req.background, partition: req.partition }))
    ]
    return () => offs.forEach((off) => off())
  }, [openTab])

  // ---------------------------------------------------------------- Speicher sparen
  // wann jeder Tab zuletzt im Vordergrund war
  const lastActive = useRef(new Map<string, number>())
  useEffect(() => {
    const now = Date.now()
    const prev = lastActive.current
    for (const t of tabs) if (!prev.has(t.id)) prev.set(t.id, now)
    prev.set(activeId, now)
    // angeklickter schlafender Tab wacht auf und lädt seine Seite neu
    const t = tabs.find((x) => x.id === activeId)
    if (t?.sleeping) updateTab(t.id, { sleeping: false, initialUrl: t.url, loading: true, webContentsId: undefined })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, tabs.length])

  /** Hintergrund-Tabs schlafen legen (älteste zuerst). Spielt ein Tab Ton ab, bleibt er wach. */
  const sleepTabs = useCallback((filter: (t: Tab, idleMs: number) => boolean, max = Infinity) => {
    const { tabs: current, activeId: active } = stateRef.current
    const now = Date.now()
    const victims = current
      .filter((t) => t.kind === 'web' && !t.sleeping && t.id !== active && !t.audible && !t.loading)
      .map((t) => ({ t, idle: now - (lastActive.current.get(t.id) ?? now) }))
      .filter(({ t, idle }) => filter(t, idle))
      .sort((a, b) => b.idle - a.idle)
      .slice(0, max)
      .map(({ t }) => t.id)
    if (!victims.length) return
    setTabs((prev) => prev.map((t) => (victims.includes(t.id) ? { ...t, sleeping: true, webContentsId: undefined, problem: undefined } : t)))
  }, [])

  useEffect(() => {
    const id = setInterval(() => {
      const minutes = stateRef.current.settings?.tabSleepMinutes ?? 30
      if (minutes > 0) sleepTabs((_t, idle) => idle > minutes * 60_000)
    }, 60_000)
    const off = api.memory.onPressure((level) => {
      // knapp → die zwei ältesten, kritisch → alle Hintergrund-Tabs
      if (level === 'moderate') sleepTabs((_t, idle) => idle > 60_000, 2)
      else if (level === 'critical') sleepTabs(() => true)
    })
    const offProblem = api.tabs.onProblem(({ webContentsId, kind, url }) =>
      setTabs((prev) =>
        prev.map((t) => {
          if (t.webContentsId !== webContentsId) return t
          // Schutzschild-Warnung nicht durch das gleichzeitige „lädt neu“ wegwischen lassen
          if (!kind && (t.problem === 'malware' || t.problem === 'phishing') && t.loading) return t
          return { ...t, problem: kind ?? undefined, problemUrl: url, loading: kind ? false : t.loading }
        })
      )
    )
    return () => {
      clearInterval(id)
      off()
      offProblem()
    }
  }, [sleepTabs])

  // Zähler beim Erscheinen der WebContents-ID nachladen (Anfragen vor dom-ready)
  useEffect(() => {
    for (const t of tabs) {
      if (t.webContentsId && t.blocked === 0) {
        void api.adblock.getCount(t.webContentsId).then((c) => c && updateTab(t.id, { blocked: c }))
      }
    }
    // nur bei neuen IDs relevant
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabs.map((t) => t.webContentsId).join(',')])

  // ---------------------------------------------------------------- Shortcuts
  const handleShortcut = useCallback(
    (sc: Shortcut) => {
      const { tabs: current, activeId: active } = stateRef.current
      const idx = current.findIndex((t) => t.id === active)
      const wv = activeWebview()
      switch (sc) {
        case 'new-tab':
          openTab('')
          setTimeout(() => addressRef.current?.focus(), 50)
          break
        case 'close-tab':
          closeTab(active)
          break
        case 'reopen-tab': {
          const last = closed.current.pop()
          if (last) openTab(last.url, { partition: last.partition })
          break
        }
        case 'focus-address':
          addressRef.current?.focus()
          break
        case 'next-tab':
          if (current.length) setActiveId(current[(idx + 1) % current.length].id)
          break
        case 'prev-tab':
          if (current.length) setActiveId(current[(idx - 1 + current.length) % current.length].id)
          break
        case 'reload':
          wv?.reload()
          break
        case 'back':
          if (wv?.canGoBack()) wv.goBack()
          break
        case 'forward':
          if (wv?.canGoForward()) wv.goForward()
          break
      }
    },
    [openTab, closeTab]
  )

  useEffect(() => api.tabs.onShortcut(handleShortcut), [handleShortcut])

  // ---------------------------------------------------------------- Aktionen
  const changeSettings = useCallback((patch: Partial<Settings>) => {
    setSettings((prev) => (prev ? { ...prev, ...patch } : prev))
    void api.settings.set(patch).then(setSettings)
  }, [])

  const launchAi = useCallback(
    async (app: AiApp, forceTab: boolean) => {
      const res = await api.launcher.launch(app, forceTab)
      if (res.mode === 'tab') openTab(res.url)
    },
    [openTab]
  )

  const toggleMute = useCallback(
    (id: string) => {
      const wv = webviews.current.get(id)
      const tab = stateRef.current.tabs.find((t) => t.id === id)
      if (!wv || !tab) return
      wv.setAudioMuted(!tab.muted)
      updateTab(id, { muted: !tab.muted })
    },
    [updateTab]
  )

  if (!settings) return <div className="h-full bg-surface-0" />

  return (
    <div className="flex h-full flex-col bg-surface-0 text-fg">
      <TabStrip
        tabs={tabs}
        activeId={activeId}
        onSelect={setActiveId}
        onClose={closeTab}
        onNew={() => handleShortcut('new-tab')}
        onToggleMute={toggleMute}
        onNewWindow={(incognito) => void api.window.open(incognito)}
        incognito={!!INCOGNITO}
      />
      <Toolbar
        ref={addressRef}
        tab={activeTab}
        mapsProvider={settings.mapsProvider}
        webDarkMode={settings.webDarkMode}
        onToggleDark={() => changeSettings({ webDarkMode: !settings.webDarkMode })}
        adblock={adblock}
        onNavigate={(input) => navigateActive(resolveInput(input, settings.mapsProvider))}
        onBack={() => activeWebview()?.goBack()}
        onForward={() => activeWebview()?.goForward()}
        onReload={() => activeWebview()?.reload()}
        onStop={() => activeWebview()?.stop()}
        onHome={() => navigateActive(settings.homepage)}
        onOpenUrl={(url) => openTab(url)}
        onMaps={() => openTab(mapsHomeUrl(settings.mapsProvider))}
        onMapsProvider={(p) => changeSettings({ mapsProvider: p })}
        onLaunchAi={(app, forceTab) => void launchAi(app, forceTab)}
        onOpenSettings={(section) => openSettings(section)}
        onOpenRemote={openRemote}
        onOpenPlayer={() => openPlayer()}
        onOpenPdf={() => openPdf()}
        mediaFx={settings.mediaFx}
        onMediaFx={(mediaFx) => changeSettings({ mediaFx })}
        mailLinks={settings.mailLinks}
        mediaLinks={settings.mediaLinks}
        onAdblockToggle={(enabled) => void api.adblock.setEnabled(enabled)}
        onWhitelistToggle={(host) => void api.adblock.toggleWhitelist(host)}
      />
      <UpdateBanner state={update} />
      <WelcomeScreen />
      <div className="relative min-h-0 flex-1 bg-surface-0">
        {activeTab?.kind === 'web' && activeTab.problem && activeTab.webContentsId && (
          <PageProblem
            kind={activeTab.problem}
            url={activeTab.problemUrl}
            onRecover={() => {
              if (activeTab.problem === 'malware' || activeTab.problem === 'phishing') void api.shield.allow(activeTab.webContentsId!, activeTab.problemUrl ?? '')
              else void api.tabs.recover(activeTab.webContentsId!)
              updateTab(activeTab.id, { problem: undefined, loading: true })
            }}
            onWait={() => updateTab(activeTab.id, { problem: undefined })}
            onBack={() => {
              const wv = activeWebview()
              updateTab(activeTab.id, { problem: undefined })
              if (wv?.canGoBack()) wv.goBack()
              else navigateActive(settings.homepage)
            }}
          />
        )}
        {activeTab?.kind === 'web' && (
          <PromptBar
            prompts={prompts.filter((p) => p.webContentsId === activeTab.webContentsId)}
            onDismiss={(p) => setPrompts((prev) => prev.filter((x) => x !== p))}
          />
        )}
        {tabs
          .filter((t) => t.kind === 'web' && !t.sleeping)
          .map((t) => (
            <WebViewPane
              key={t.id}
              tab={t}
              active={t.id === activeId}
              onUpdate={updateTab}
              onRef={registerWebview}
              lightCanvas={!settings.webDarkMode}
            />
          ))}
        {tabs
          .filter((t) => t.remote && (t.kind === 'ssh' || t.kind === 'vnc'))
          .map((t) =>
            t.kind === 'ssh' ? <SshTab key={t.id} conn={t.remote!} active={t.id === activeId} /> : <VncTab key={t.id} conn={t.remote!} active={t.id === activeId} />
          )}
        {tabs.some((t) => t.kind === 'player') && (
          <PlayerTab active={activeTab?.kind === 'player'} incoming={playerIncoming} onIncomingHandled={() => setPlayerIncoming([])} />
        )}
        {tabs
          .filter((t) => t.kind === 'pdf')
          .map((t) => (
            <PdfTab
              key={t.id}
              file={t.pdf ?? null}
              active={t.id === activeId}
              onTitle={(title, dirty) => updateTab(t.id, { title: dirty ? `● ${title}` : title, dirty })}
              onOpenUrl={(url) => openTab(url)}
            />
          ))}
        {activeTab?.kind === 'remote' && <RemotePage onOpenSession={openSession} onOpenUrl={(url) => openTab(url)} />}
        {activeTab?.kind === 'settings' && (
          <SettingsPage
            settings={settings}
            adblock={adblock}
            update={update}
            section={settingsSection}
            onSection={setSettingsSection}
            onChange={changeSettings}
            onOpenInProfile={(p) => openTab(settings.homepage, { partition: partitionForProfile(p) })}
            onOpenUrl={(url) => openTab(url)}
          />
        )}
      </div>
    </div>
  )
}
