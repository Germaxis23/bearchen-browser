import { useCallback, useEffect, useRef, useState } from 'react'
import type { WebviewTag } from 'electron'
import {
  DEFAULT_SETTINGS,
  partitionForProfile,
  type AdblockStatus,
  type AiApp,
  type OpenTabRequest,
  type Settings,
  type Shortcut,
  type UpdateState
} from '@shared/types'
import { SettingsPage } from '@/components/SettingsPage'
import { TabStrip } from '@/components/TabStrip'
import { Toolbar } from '@/components/Toolbar'
import { UpdateBanner } from '@/components/UpdateBanner'
import { WebViewPane } from '@/components/WebViewPane'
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
    title: kind === 'settings' ? 'Einstellungen' : '',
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

  const closeTab = useCallback((id: string) => {
    const { tabs: current, activeId: active } = stateRef.current
    const idx = current.findIndex((t) => t.id === id)
    if (idx < 0) return
    const tab = current[idx]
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
      api.tabs.onOpen((req: OpenTabRequest) => openTab(req.url, { background: req.background, partition: req.partition }))
    ]
    return () => offs.forEach((off) => off())
  }, [openTab])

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
        onAdblockToggle={(enabled) => void api.adblock.setEnabled(enabled)}
        onWhitelistToggle={(host) => void api.adblock.toggleWhitelist(host)}
      />
      <UpdateBanner state={update} />
      <WelcomeScreen />
      <div className="relative min-h-0 flex-1 bg-surface-0">
        {tabs
          .filter((t) => t.kind === 'web')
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
