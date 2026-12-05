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
  /** Nach dem Anmelden anbieten, Zugangsdaten verschlüsselt zu speichern. */
  savePasswords: boolean
  /** Einmalcodes (z. B. Disney+-PIN) aus dem angemeldeten Gmail lesen und zum Einfügen anbieten. */
  otpFromGmail: boolean
  /** Hintergrund-Tabs nach so vielen Minuten schlafen legen (0 = nur bei RAM-Knappheit). */
  tabSleepMinutes: number
  /** Schutzschild: Schadsoftware-/Phishing-Seiten und Zugriffe aufs Heimnetz blockieren. */
  shieldEnabled: boolean
  /** Downloads prüfen (Zipbomben, getarnte Dateien, Windows Defender). */
  downloadScan: boolean
  /** Hover-Menü am Mail-Knopf: deine Postfächer */
  mailLinks: QuickLink[]
  /** Hover-Menü am Medien-Knopf: Streaming-Dienste */
  mediaLinks: QuickLink[]
  /** gewählte Geräte (null = Windows-Standard) */
  mediaDevices: DevicePrefs
  /** Klang- und Bildverbesserung für Medien */
  mediaFx: MediaFx
}

/* ---------------- Medien: Geräte, Klang, Bild, Wiedergabe (siehe shared/mediaHelper.ts) */
export interface DeviceRef {
  label: string
  /** n-tes Gerät mit genau diesem Namen (es gibt doppelte Namen) */
  nth: number
}

export interface DevicePrefs {
  output: DeviceRef | null
  input: DeviceRef | null
  camera: DeviceRef | null
}

export interface MediaFx {
  audio: { enabled: boolean; eq: number[]; boost: number; voice: number }
  video: { enabled: boolean; brightness: number; contrast: number; saturation: number; sharpen: number }
  camera: CameraFx
}

export type CameraFilter = 'none' | 'warm' | 'cool' | 'vivid' | 'bw' | 'sepia' | 'cinema' | 'beauty'

/** Live-Verbesserung der eigenen Kamera (gilt für Webseiten und die Vorschau) */
export interface CameraFx {
  enabled: boolean
  /** Automatik: Belichtung, Schatten und Weißabgleich passen sich laufend ans Bild an */
  auto: boolean
  /** -1 … 1 (0 = unverändert) */
  brightness: number
  contrast: number
  saturation: number
  /** -1 (kühl) … 1 (warm) */
  warmth: number
  sharpen: number
  /** Bildrauschen bei wenig Licht glätten, 0 … 1 */
  denoise: number
  /** Haut weichzeichnen, 0 … 1 */
  soft: number
  filter: CameraFilter
  /** KI: Gesicht und Person richtig belichten (auch bei Gegenlicht/Fenster im Rücken) */
  faceLight: boolean
  /** Nachtsicht & HDR: dunkle Bereiche aufhellen, helle zurückholen, 0 … 1 */
  hdr: number
  /** KI: Hintergrund weichzeichnen oder ersetzen */
  background: CameraBackground
  /** Stärke der Hintergrund-Unschärfe, 0 … 1 */
  bgBlur: number
  /** Ersatzfarbe '#rrggbb' */
  bgColor: string
  /** Eigenes Hintergrundbild (ID aus der Hintergrund-Sammlung) */
  bgImage: string | null
  /** KI: Bildausschnitt folgt dem Gesicht */
  framing: boolean
  /** Digitaler Zoom 1 … 2,5 */
  zoom: number
  /** Spiegeln (so sehen dich auch die anderen) */
  mirror: boolean
  /** Bild um 180° drehen (Kamera hängt kopfüber) */
  flip: boolean
  /** KI-Hochskalierung beim Zoomen/Framing (FSRCNN) */
  superRes: boolean
  /** Flimmern von Lampen/Neonlicht unterdrücken */
  flicker: boolean
}

export type CameraBackground = 'none' | 'blur' | 'color' | 'image'

/** Eigenes Hintergrundbild für die Kamera */
export interface CameraBackgroundImage {
  id: string
  /** kleines Vorschaubild (data:-URL) */
  thumb: string
}

export interface MediaStatus {
  count: number
  /** Klangverbesserung für das Hauptmedium nicht möglich (DRM/fremde Quelle) */
  fxBlocked: boolean
  /** Ton des Hauptmediums läuft gerade durch EQ/Boost */
  fxActive: boolean
  playing: boolean
  loop: boolean
  rate: number
  a: number | null
  b: number | null
  time: number
  duration: number
  pip: boolean
}

export type MediaCommand =
  | { type: 'status' }
  | { type: 'devices'; prefs: DevicePrefs }
  | { type: 'fx'; fx: MediaFx }
  | { type: 'loop'; on: boolean }
  | { type: 'rate'; rate: number }
  | { type: 'ab'; point: 'a' | 'b' | 'clear'; at?: number }
  | { type: 'seek'; delta: number }
  | { type: 'pip' }
  | { type: 'toggle' }
  | { type: 'context' }


export interface QuickLink {
  name: string
  url: string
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

export type MemoryPressure = 'normal' | 'moderate' | 'critical'

/** Problem einer Seite: abgestürzt, Speicher voll, hängt – oder null = wieder ok. */
export interface TabProblem {
  webContentsId: number
  kind: 'crashed' | 'oom' | 'hung' | 'malware' | 'phishing' | null
  /** bei malware/phishing: die blockierte Adresse */
  url?: string
}

/** Eine PDF-Datei auf der Festplatte */
export interface PdfFile {
  path: string
  name: string
  size: number
}

/** Gespeicherte Unterschrift (PNG als data:-URL, verschlüsselt abgelegt) */
export interface PdfSignature {
  id: string
  name: string
  dataUrl: string
}

export interface DownloadEntry {
  id: string
  url: string
  filename: string
  path: string
  received: number
  total: number
  state: 'progress' | 'paused' | 'completed' | 'cancelled' | 'interrupted'
  started: number
  archive: boolean
  /** Windows Defender hat die Datei entfernt */
  removed?: boolean
  check: { status: 'pending' | 'checking' | 'clean' | 'warn' | 'danger' | 'skipped'; notes: string[] }
}

export interface ActionResult {
  ok: boolean
  message: string
}

/** Gespeicherte Fernverbindung (ohne Passwort). */
export interface RemoteConnection {
  id: string
  type: 'ssh' | 'rdp' | 'vnc' | 'web'
  name: string
  host: string
  port: number
  username: string
  /** SSH: Pfad zum privaten Schlüssel */
  keyPath?: string
  /** web: Adresse der Web-Konsole (z. B. HP iLO) */
  url?: string
}

export interface SshEvent {
  sessionId: string
  type: 'data' | 'status' | 'hostkey' | 'closed'
  text: string
}

export interface ShieldStatus {
  enabled: boolean
  lists: { id: string; name: string; rules: number }[]
  updated: number
  blocked: number
}

/** Gespeicherter Login ohne Passwort (das gibt es nur einzeln über reveal()). */
export interface PasswordEntryInfo {
  id: string
  site: string
  host: string
  username: string
  updated: number
}

export interface PasswordList {
  /** false, wenn Windows keine Verschlüsselung anbietet – dann wird nichts gespeichert. */
  available: boolean
  entries: PasswordEntryInfo[]
  /** Seiten, für die nie gefragt werden soll. */
  never: string[]
}

/** Hinweise, die der Browser über einer Webseite einblendet. */
export type PagePrompt =
  | { kind: 'save'; webContentsId: number; site: string; username: string; update: boolean }
  | { kind: 'choose'; webContentsId: number; site: string; accounts: { id: string; username: string }[] }
  | { kind: 'otp'; webContentsId: number; site: string; code: string; from: string; subject: string; senderMatches: boolean }
  | { kind: 'permission'; webContentsId: number; requestId: string; site: string; camera: boolean; microphone: boolean; incognito: boolean }

export type SitePermissionKind = 'camera' | 'microphone'

/** Gemerkte Entscheidung einer Seite (Einstellungen → Sicherheit). */
export interface SitePermission {
  origin: string
  kind: SitePermissionKind
  decision: 'allow' | 'block'
}

/** Ein Messpunkt des Ressourcen-Verlaufs (Bytes). */
export interface ResourceSample {
  t: number
  ram: number
  disk: number
}

export interface ResourceReport {
  now: number
  ram: { total: number; byType: { label: string; bytes: number }[] }
  disk: { total: number; parts: { label: string; bytes: number }[]; measuredAt: number; install: number }
  history: ResourceSample[]
  intervalMs: number
}

/** API, die der Preload als `window.browser` bereitstellt. */
export interface BrowserAPI {
  platform: string
  app: {
    info(): Promise<{ version: string; packaged: boolean }>
    /** Aktueller RAM-/Festplattenverbrauch und Verlauf der letzten 7 Stunden. */
    resources(): Promise<ResourceReport>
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
  passwords: {
    list(): Promise<PasswordList>
    reveal(id: string): Promise<string>
    remove(id: string): Promise<PasswordList>
    removeNever(site: string): Promise<PasswordList>
    /** Antwort auf die Frage „Passwort speichern?“ */
    respond(webContentsId: number, action: 'save' | 'never' | 'dismiss'): Promise<void>
    /** Gespeicherten Login in die Seite einfügen. */
    fill(webContentsId: number, id: string): Promise<void>
  }
  otp: {
    fill(webContentsId: number): Promise<void>
    dismiss(webContentsId: number): Promise<void>
  }
  prompts: {
    onShow(cb: (p: PagePrompt) => void): () => void
    onClear(cb: (c: { webContentsId: number; kind: PagePrompt['kind'] }) => void): () => void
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
    onProblem(cb: (p: TabProblem) => void): () => void
    /** Abgestürzte/hängende Seite neu starten. */
    recover(webContentsId: number): Promise<void>
  }
  downloads: {
    list(): Promise<DownloadEntry[]>
    onChanged(cb: (list: DownloadEntry[]) => void): () => void
    /** Fehlermeldung oder null */
    open(id: string): Promise<string | null>
    show(id: string): Promise<void>
    cancel(id: string): Promise<void>
    /** Datei in den Papierkorb und aus der Liste */
    remove(id: string): Promise<DownloadEntry[]>
    clear(): Promise<DownloadEntry[]>
  }
  archive: {
    extract(downloadId: string): Promise<ActionResult>
    /** Archiv per Dialog wählen und entpacken (null = abgebrochen) */
    pickExtract(): Promise<ActionResult | null>
    pickCreate(mode: 'files' | 'folder', format: 'zip' | '7z'): Promise<ActionResult | null>
  }
  remote: {
    list(): Promise<RemoteConnection[]>
    save(c: Partial<RemoteConnection>): Promise<RemoteConnection[]>
    remove(id: string): Promise<RemoteConnection[]>
    pickKey(): Promise<string | null>
    /** Windows-Remotedesktop (mstsc) starten */
    rdp(id: string): Promise<void>
    /** lokale Websocket-Brücke für noVNC */
    vnc(id: string): Promise<{ url: string }>
    sshConnect(id: string, cols: number, rows: number, secret: { password?: string; passphrase?: string }): Promise<string>
    sshInput(sessionId: string, data: string): void
    sshResize(sessionId: string, cols: number, rows: number): void
    sshHostKey(sessionId: string, ok: boolean): Promise<void>
    sshForgetHost(id: string): Promise<void>
    sshClose(sessionId: string): Promise<void>
    onSsh(cb: (e: SshEvent) => void): () => void
  }
  media: {
    /** Befehl an die Medien eines Tabs (null = keine Medien gefunden) */
    command(webContentsId: number, cmd: MediaCommand): Promise<MediaStatus | null>
    /** lokale Mediendateien wählen → abspielbare Adressen */
    pickFiles(): Promise<{ name: string; url: string; path: string }[]>
    /** Datei (z. B. Download) im Player öffnen */
    fileUrl(path: string): Promise<{ name: string; url: string; path: string } | null>
    /** Pfad einer hineingezogenen Datei */
    pathFor(file: File): string
    /** nicht abspielbare Datei mit dem Windows-Standardprogramm öffnen */
    openExternal(path: string): Promise<void>
  }
  pdf: {
    /** PDF-Dateien über den Windows-Dialog wählen */
    pick(multi?: boolean): Promise<PdfFile[]>
    /** Inhalt einer PDF-Datei lesen */
    read(path: string): Promise<Uint8Array>
    /** speichern: mit path direkt überschreiben, sonst (oder mit saveAs) „Speichern unter“-Dialog */
    save(bytes: Uint8Array, suggestedName: string, path?: string, saveAs?: boolean): Promise<PdfFile | null>
    /** mehrere Dateien in einen gewählten Ordner schreiben → Ordnerpfad */
    saveMany(files: { name: string; bytes: Uint8Array }[]): Promise<string | null>
    /** Bilder wählen (für Bild einfügen / Bilder → PDF) */
    pickImages(multi?: boolean): Promise<{ name: string; mime: string; bytes: Uint8Array }[]>
    /** Schrift-, CMap- und WASM-Daten von pdf.js (lokal gebündelt) */
    asset(kind: string, filename: string): Promise<Uint8Array>
    /** Info zu einer hineingezogenen oder heruntergeladenen PDF */
    info(path: string): Promise<PdfFile | null>
    /** Hauptprozess möchte eine PDF im Editor öffnen (z. B. angeklickter PDF-Link) */
    onOpen(cb: (file: PdfFile) => void): () => void
    signatures: {
      list(): Promise<PdfSignature[]>
      save(name: string, dataUrl: string): Promise<PdfSignature[]>
      remove(id: string): Promise<PdfSignature[]>
    }
  }
  /** Eigene Hintergrundbilder für die Kamera */
  cameraBackgrounds: {
    list(): Promise<CameraBackgroundImage[]>
    /** Bild wählen (Dialog) und übernehmen; null = abgebrochen */
    add(): Promise<CameraBackgroundImage | null>
    remove(id: string): Promise<CameraBackgroundImage[]>
  }
  permissions: {
    /** Antwort auf „Darf diese Seite Kamera/Mikrofon nutzen?“ */
    respond(requestId: string, allow: boolean, remember: boolean): Promise<void>
    list(): Promise<SitePermission[]>
    remove(origin: string, kind: SitePermissionKind): Promise<SitePermission[]>
  }
  shield: {
    status(): Promise<ShieldStatus>
    /** Blockierte Seite trotzdem öffnen (gilt bis zum Neustart). */
    allow(webContentsId: number, url: string): Promise<void>
  }
  memory: {
    onPressure(cb: (level: MemoryPressure) => void): () => void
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
  activeProfile: 'main',
  savePasswords: true,
  otpFromGmail: true,
  tabSleepMinutes: 30,
  shieldEnabled: true,
  downloadScan: true,
  mediaDevices: { output: null, input: null, camera: null },
  mediaFx: {
    audio: { enabled: false, eq: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], boost: 100, voice: 0 },
    video: { enabled: false, brightness: 1, contrast: 1, saturation: 1, sharpen: 0 },
    camera: {
      enabled: false, auto: true, brightness: 0, contrast: 1, saturation: 1, warmth: 0, sharpen: 0.3, denoise: 0.5, soft: 0, filter: 'none',
      faceLight: true, hdr: 0.5, background: 'none', bgBlur: 0.6, bgColor: '#2b2f3a', bgImage: null,
      framing: false, zoom: 1, mirror: false, flip: false, superRes: true, flicker: false
    }
  },
  mailLinks: [{ name: 'Gmail', url: 'https://mail.google.com/mail/u/0/' }],
  mediaLinks: [
    { name: 'YouTube', url: 'https://www.youtube.com' },
    { name: 'Twitch', url: 'https://www.twitch.tv' },
    { name: 'Disney+', url: 'https://www.disneyplus.com' },
    { name: 'Netflix', url: 'https://www.netflix.com' },
    { name: 'Paramount+', url: 'https://www.paramountplus.com' },
    { name: 'Prime Video', url: 'https://www.primevideo.com' }
  ]
}

export function partitionForProfile(profile: string): string {
  return `persist:${profile === 'main' ? 'main' : `profile-${profile}`}`
}

/** Kanäle zwischen Webseiten-Preload (electron/webPreload.ts) und Main-Process. */
export const WEB_IPC = {
  pwUsername: 'webpw:username',
  pwSubmit: 'webpw:submit',
  pwFillRequest: 'webpw:fill-request',
  pwFill: 'webpw:fill',
  otpField: 'webotp:field',
  otpFill: 'webotp:fill',
  mediaInit: 'webmedia:init',
  /** Seite möchte eine Verbindung zum KI-Bildhelfer (Antwort kommt als MessagePort) */
  visionWant: 'vision:want',
  visionPort: 'vision:port'
} as const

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
  appResources: 'app:resources',
  pwList: 'pw:list',
  pwReveal: 'pw:reveal',
  pwRemove: 'pw:remove',
  pwRemoveNever: 'pw:remove-never',
  pwRespond: 'pw:respond',
  pwFill: 'pw:fill',
  otpFill: 'otp:fill',
  otpDismiss: 'otp:dismiss',
  promptShow: 'prompt:show',
  memoryPressure: 'memory:pressure',
  tabsProblem: 'tabs:problem',
  tabsRecover: 'tabs:recover',
  shieldStatus: 'shield:status',
  mediaCommand: 'media:command',
  permRespond: 'perm:respond',
  permList: 'perm:list',
  permRemove: 'perm:remove',
  mediaPick: 'media:pick',
  mediaFileUrl: 'media:file-url',
  mediaOpenExternal: 'media:open-external',
  pdfPick: 'pdf:pick',
  pdfRead: 'pdf:read',
  pdfSave: 'pdf:save',
  pdfSaveMany: 'pdf:save-many',
  pdfPickImages: 'pdf:pick-images',
  pdfAsset: 'pdf:asset',
  pdfOpen: 'pdf:open',
  pdfInfo: 'pdf:info',
  pdfSignatures: 'pdf:signatures',
  pdfSignatureSave: 'pdf:signature-save',
  pdfSignatureRemove: 'pdf:signature-remove',
  camBgList: 'cambg:list',
  camBgAdd: 'cambg:add',
  camBgRemove: 'cambg:remove',
  remoteList: 'remote:list',
  remoteSave: 'remote:save',
  remoteDelete: 'remote:delete',
  remotePickKey: 'remote:pick-key',
  remoteRdp: 'remote:rdp',
  vncOpen: 'remote:vnc',
  sshConnect: 'ssh:connect',
  sshInput: 'ssh:input',
  sshResize: 'ssh:resize',
  sshHostKey: 'ssh:hostkey',
  sshForgetHost: 'ssh:forget-host',
  sshClose: 'ssh:close',
  sshEvent: 'ssh:event',
  downloadsList: 'downloads:list',
  downloadsChanged: 'downloads:changed',
  downloadsOpen: 'downloads:open',
  downloadsShow: 'downloads:show',
  downloadsCancel: 'downloads:cancel',
  downloadsDelete: 'downloads:delete',
  downloadsClear: 'downloads:clear',
  archiveExtract: 'archive:extract',
  archivePickExtract: 'archive:pick-extract',
  archivePickCreate: 'archive:pick-create',
  shieldAllow: 'shield:allow',
  promptClear: 'prompt:clear',
  tabsOpen: 'tabs:open',
  tabsShortcut: 'tabs:shortcut'
} as const
