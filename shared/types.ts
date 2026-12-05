/**
 * Gemeinsame Typen für Main-Process, Preload und Renderer.
 * Keine Laufzeit-Imports hier – nur Typen und Konstanten.
 */

export type MapsProvider = 'google' | 'apple'
export type AiApp = 'claude' | 'gemini'

export interface FilterListConfig {
  id: string
  name: string
  url: string
  enabled: boolean
}

export interface Settings {
  homepage: string
  mapsProvider: MapsProvider
  /** Dunkles Design für alle Webseiten (echtes Dark-Theme der Seite oder Farbumkehr). */
  webDarkMode: boolean
  adblockEnabled: boolean
  /** Domains, auf denen der Blocker nicht greift (z. B. "example.com"). */
  adblockWhitelist: string[]
  filterLists: FilterListConfig[]
  /** Optionale, manuell gesetzte Pfade zu den KI-Desktop-Apps. */
  claudeExePath: string
  geminiExePath: string
  /** Profilnamen. "main" entspricht der Session "persist:main". */
  profiles: string[]
  activeProfile: string
}

export interface ExtensionEntry {
  path: string
  name: string
  version: string
  enabled: boolean
  /** Electron-Extension-ID, solange geladen. */
  id?: string
  error?: string
}

export interface FilterListStatus {
  id: string
  name: string
  enabled: boolean
  rules: number
  updatedAt: number | null
  error?: string
}

export interface AdblockStatus {
  enabled: boolean
  totalRules: number
  loading: boolean
  lists: FilterListStatus[]
  whitelist: string[]
}

export interface BlockedCountEvent {
  webContentsId: number
  count: number
}

export interface AiAppStatus {
  app: AiApp
  installed: boolean
  exePath: string | null
}

export interface LaunchResult {
  mode: 'desktop' | 'tab'
  url: string
  exePath?: string
  error?: string
}

export type UpdateStatus =
  | 'disabled'
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'error'

export interface UpdateState {
  status: UpdateStatus
  version?: string
  percent?: number
  error?: string
}

export type Shortcut =
  | 'new-tab'
  | 'close-tab'
  | 'focus-address'
  | 'next-tab'
  | 'prev-tab'
  | 'reload'
  | 'back'
  | 'forward'
  | 'reopen-tab'

export interface OpenTabRequest {
  url: string
  background?: boolean
  partition?: string
}

/** API, die der Preload als `window.browser` bereitstellt. */
export interface BrowserAPI {
  platform: string
  app: {
    info(): Promise<{ version: string; packaged: boolean }>
  }
  settings: {
    get(): Promise<Settings>
    set(patch: Partial<Settings>): Promise<Settings>
    onChanged(cb: (s: Settings) => void): () => void
  }
  adblock: {
    getStatus(): Promise<AdblockStatus>
    setEnabled(enabled: boolean): Promise<AdblockStatus>
    toggleWhitelist(host: string): Promise<AdblockStatus>
    refreshLists(): Promise<AdblockStatus>
    getCount(webContentsId: number): Promise<number>
    onBlocked(cb: (e: BlockedCountEvent) => void): () => void
    onStatus(cb: (s: AdblockStatus) => void): () => void
  }
  extensions: {
    list(): Promise<ExtensionEntry[]>
    add(): Promise<ExtensionEntry[]>
    setEnabled(path: string, enabled: boolean): Promise<ExtensionEntry[]>
    remove(path: string): Promise<ExtensionEntry[]>
  }
  launcher: {
    status(): Promise<AiAppStatus[]>
    launch(app: AiApp, forceTab?: boolean): Promise<LaunchResult>
    pickExe(app: AiApp): Promise<string | null>
  }
  updater: {
    getState(): Promise<UpdateState>
    check(): Promise<UpdateState>
    install(): Promise<void>
    onState(cb: (s: UpdateState) => void): () => void
  }
  pin: {
    hash(pin: string): Promise<string>
    verify(pin: string, stored: string): Promise<boolean>
  }
  window: {
    /** Farben der nativen Fenster-Buttons (Windows-Titelleiste) an das Theme anpassen. */
    setTitleBarColors(color: string, symbolColor: string): Promise<void>
    /** Neues Browserfenster öffnen (incognito = privates Fenster ohne Speicherung). */
    open(incognito: boolean): Promise<void>
    /** Partition dieses Fensters, falls es ein Inkognito-Fenster ist, sonst null. */
    incognitoPartition: string | null
  }
  tabs: {
    onOpen(cb: (req: OpenTabRequest) => void): () => void
    onShortcut(cb: (s: Shortcut) => void): () => void
  }
}

export const DEFAULT_FILTER_LISTS: FilterListConfig[] = [
  { id: 'easylist', name: 'EasyList', url: 'https://easylist.to/easylist/easylist.txt', enabled: true },
  { id: 'easyprivacy', name: 'EasyPrivacy', url: 'https://easylist.to/easylist/easyprivacy.txt', enabled: true },
  { id: 'easylist-de', name: 'EasyList Germany', url: 'https://easylist.to/easylistgermany/easylistgermany.txt', enabled: true },
  { id: 'ubo-filters', name: 'uBlock Filters', url: 'https://ublockorigin.github.io/uAssets/filters/filters.txt', enabled: true },
  { id: 'ubo-privacy', name: 'uBlock Privacy', url: 'https://ublockorigin.github.io/uAssets/filters/privacy.txt', enabled: true }
]

export const DEFAULT_SETTINGS: Settings = {
  homepage: 'https://www.google.com',
  mapsProvider: 'google',
  webDarkMode: true,
  adblockEnabled: true,
  adblockWhitelist: [],
  filterLists: DEFAULT_FILTER_LISTS,
  claudeExePath: '',
  geminiExePath: '',
  profiles: ['main'],
  activeProfile: 'main'
}

export function partitionForProfile(profile: string): string {
  return `persist:${profile === 'main' ? 'main' : `profile-${profile}`}`
}

export const IPC = {
  settingsGet: 'settings:get',
  settingsSet: 'settings:set',
  settingsChanged: 'settings:changed',
  adblockStatus: 'adblock:status',
  adblockSetEnabled: 'adblock:set-enabled',
  adblockToggleWhitelist: 'adblock:toggle-whitelist',
  adblockRefresh: 'adblock:refresh',
  adblockGetCount: 'adblock:get-count',
  adblockBlocked: 'adblock:blocked',
  adblockStatusChanged: 'adblock:status-changed',
  extList: 'ext:list',
  extAdd: 'ext:add',
  extSetEnabled: 'ext:set-enabled',
  extRemove: 'ext:remove',
  launcherStatus: 'launcher:status',
  launcherLaunch: 'launcher:launch',
  launcherPickExe: 'launcher:pick-exe',
  updaterGetState: 'updater:get-state',
  updaterCheck: 'updater:check',
  updaterInstall: 'updater:install',
  updaterState: 'updater:state',
  pinHash: 'pin:hash',
  pinVerify: 'pin:verify',
  windowTitleBar: 'window:title-bar',
  windowOpen: 'window:open',
  appInfo: 'app:info',
  tabsOpen: 'tabs:open',
  tabsShortcut: 'tabs:shortcut'
} as const
