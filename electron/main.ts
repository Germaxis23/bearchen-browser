import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, Menu, nativeImage, session, shell, webContents, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { IPC, type AiApp, type MediaCommand, type MediaStatus, type OpenTabRequest, type QuickLink, type Settings, type Shortcut } from '@shared/types'
import { adBlocker } from './adblocker'
import { darkMode } from './darkmode'
import { extensionManager } from './extensions'
import { getStatus as getLauncherStatus, launch, pickExecutable } from './launcher'
import { hashPin, verifyPin } from './security/pin'
import {
  configureBrowsingSession,
  destroyIncognitoSession,
  getBrowsingSession,
  initSessions,
  isAllowedPartition,
  isIncognitoPartition,
  newIncognitoPartition,
  partitionOf
} from './sessions'
import { settingsStore } from './settings'
import { getResourceReport, initResourceMonitor } from './resources'
import { initPasswords } from './passwords'
import { initOtp } from './otp'
import { initMemoryGuard, watchPage } from './memory'
import { shield } from './shield'
import { initDownloads } from './downloads'
import { initPdf, pdfInfo } from './pdf'
import { initVision, stopVision } from './vision'
import { initRemote } from './remote'
import { initSitePermissions } from './sitePermissions'
import { cleanMediaSettings, frameCommand, frameSnapshot, initMedia, onMediaSettingsChanged, registerMediaScheme } from './media'
import { checkForUpdates, getUpdateState, initUpdater, installUpdate, onUpdateState } from './updater'
import { attachLoginIdentity, CHROME_USER_AGENT, sanitizeUserAgent } from './useragent'

// ---------------------------------------------------------------------------
// Chromium-Tarnung – muss vor app.ready gesetzt werden
// ---------------------------------------------------------------------------
// navigator.webdriver bleibt false, ohne Scripts in Seiten zu injizieren
app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled')
app.userAgentFallback = CHROME_USER_AGENT

// Entwicklungsversion mit eigenem Datenordner: läuft parallel zur installierten App und
// berührt deren Logins, Cookies und Einstellungen nicht.
if (!app.isPackaged) app.setPath('userData', join(app.getPath('appData'), 'Bärchen Browser Dev'))

// ---------------------------------------------------------------------------
// Fensterverwaltung: beliebig viele Browserfenster, normale und Inkognito
// ---------------------------------------------------------------------------
const uiWindows = new Set<BrowserWindow>()
let lastFocused: BrowserWindow | null = null

if (!app.requestSingleInstanceLock()) {
  app.quit()
}

app.on('second-instance', () => {
  const win = lastFocused ?? [...uiWindows][0]
  if (!win) return createWindow()
  if (win.isMinimized()) win.restore()
  win.focus()
})

function isUiWindow(win: BrowserWindow | null | undefined): win is BrowserWindow {
  return !!win && !win.isDestroyed() && uiWindows.has(win)
}

/** An alle Browserfenster senden (Einstellungen, Updates, Blocker-Zähler …). */
function broadcast(channel: string, ...args: unknown[]): void {
  for (const win of uiWindows) if (!win.isDestroyed()) win.webContents.send(channel, ...args)
}

/** Das Browserfenster, zu dem eine Webseite gehört (Webview-Host oder Opener). */
function hostWindowOf(contents: WebContents): BrowserWindow | null {
  const host = contents.hostWebContents ? BrowserWindow.fromWebContents(contents.hostWebContents) : BrowserWindow.fromWebContents(contents)
  if (isUiWindow(host)) return host
  return isUiWindow(lastFocused) ? lastFocused : ([...uiWindows][0] ?? null)
}

function sendToHost(contents: WebContents, channel: string, ...args: unknown[]): void {
  hostWindowOf(contents)?.webContents.send(channel, ...args)
}

/** Neuer Tab im selben Fenster und in derselben Session wie die auslösende Seite. */
function openTabFrom(contents: WebContents, req: OpenTabRequest): void {
  const partition = req.partition ?? partitionOf(contents.session)
  sendToHost(contents, IPC.tabsOpen, { ...req, partition })
}

// ---------------------------------------------------------------------------
// Tastenkürzel (funktionieren auch, wenn der Fokus in einer Webseite liegt)
// ---------------------------------------------------------------------------
function shortcutFor(input: Electron.Input): Shortcut | null {
  if (input.type !== 'keyDown') return null
  const ctrl = input.control || input.meta
  const key = input.key.toLowerCase()
  if (ctrl && !input.shift && key === 't') return 'new-tab'
  if (ctrl && input.shift && key === 't') return 'reopen-tab'
  if (ctrl && key === 'w') return 'close-tab'
  if ((ctrl && key === 'l') || (input.alt && key === 'd') || key === 'f6') return 'focus-address'
  if (ctrl && key === 'tab') return input.shift ? 'prev-tab' : 'next-tab'
  if (key === 'f5' || (ctrl && key === 'r')) return 'reload'
  if (input.alt && key === 'arrowleft') return 'back'
  if (input.alt && key === 'arrowright') return 'forward'
  return null
}

function attachShortcuts(contents: WebContents): void {
  contents.on('before-input-event', (event, input) => {
    // Fenster-Kürzel direkt im Main-Process behandeln
    const ctrl = input.control || input.meta
    if (input.type === 'keyDown' && ctrl && input.key.toLowerCase() === 'n') {
      event.preventDefault()
      createWindow({ incognito: input.shift })
      return
    }
    const sc = shortcutFor(input)
    if (!sc) return
    event.preventDefault()
    sendToHost(contents, IPC.tabsShortcut, sc)
  })
}

// ---------------------------------------------------------------------------
// Kontextmenü für Webseiten
// ---------------------------------------------------------------------------
const fmtTime = (s: number): string => {
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = String(Math.floor(s % 60)).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}

/** Link zur Seite mit aktueller Zeit (YouTube versteht ?t=…). */
function linkAtTime(pageUrl: string, time: number): string {
  try {
    const u = new URL(pageUrl)
    if (/(^|\.)youtube\.com$|^youtu\.be$/.test(u.hostname)) u.searchParams.set('t', `${Math.floor(time)}s`)
    return u.href
  } catch {
    return pageUrl
  }
}

async function saveSnapshot(contents: WebContents, frame: Electron.WebFrameMain, toClipboard: boolean): Promise<void> {
  const data = await frameSnapshot(frame)
  if (!data) {
    void dialog.showMessageBox({ type: 'info', message: 'Standbild nicht möglich', detail: 'Dieses Video ist kopiergeschützt oder kommt von einem fremden Server.' })
    return
  }
  const img = nativeImage.createFromDataURL(data)
  if (toClipboard) return clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(img.toPNG())], { type: 'image/png' }) })])
  const dir = join(app.getPath('pictures'), 'Bärchen Standbilder')
  mkdirSync(dir, { recursive: true })
  const title = (contents.getTitle() || 'Video').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)
  const file = join(dir, `${title} ${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}.png`)
  writeFileSync(file, img.toPNG())
  shell.showItemInFolder(file)
}

/** Menüpunkte für ein rechtsgeklicktes Video (Loop, A–B, Tempo, Standbild …). */
function videoMenu(contents: WebContents, frame: Electron.WebFrameMain, s: MediaStatus): Electron.MenuItemConstructorOptions[] {
  const run = (cmd: MediaCommand): void => void frameCommand(frame, cmd)
  const fx = settingsStore.get().mediaFx
  return [
    { label: s.playing ? 'Pause' : 'Abspielen', click: () => run({ type: 'toggle' }) },
    { label: 'Endlos-Loop', type: 'checkbox', checked: s.loop, click: () => run({ type: 'loop', on: !s.loop }) },
    {
      label: 'Abschnitt wiederholen (A–B)',
      submenu: [
        { label: `Anfang (A) hier setzen – ${fmtTime(s.time)}${s.a !== null ? ` (bisher ${fmtTime(s.a)})` : ''}`, click: () => run({ type: 'ab', point: 'a', at: s.time }) },
        { label: `Ende (B) hier setzen – ${fmtTime(s.time)}${s.b !== null ? ` (bisher ${fmtTime(s.b)})` : ''}`, click: () => run({ type: 'ab', point: 'b', at: s.time }) },
        { type: 'separator' },
        { label: 'A–B aufheben', enabled: s.a !== null || s.b !== null, click: () => run({ type: 'ab', point: 'clear' }) }
      ]
    },
    {
      label: `Geschwindigkeit (${String(s.rate).replace('.', ',')}×)`,
      submenu: [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 3].map((r) => ({
        label: r === 1 ? 'Normal' : `${String(r).replace('.', ',')}×`,
        type: 'radio' as const,
        checked: Math.abs(s.rate - r) < 0.01,
        click: () => run({ type: 'rate', rate: r })
      }))
    },
    { label: '10 Sekunden zurück', click: () => run({ type: 'seek', delta: -10 }) },
    { label: '10 Sekunden vor', click: () => run({ type: 'seek', delta: 10 }) },
    { type: 'separator' },
    { label: 'Bild-in-Bild', type: 'checkbox', checked: s.pip, click: () => run({ type: 'pip' }) },
    { label: 'Standbild speichern', click: () => void saveSnapshot(contents, frame, false) },
    { label: 'Standbild kopieren', click: () => void saveSnapshot(contents, frame, true) },
    { label: `Link ab ${fmtTime(s.time)} kopieren`, click: () => clipboard.writeText(linkAtTime(contents.getURL(), s.time)) },
    { type: 'separator' },
    {
      label: 'Klangverbesserung (EQ)',
      type: 'checkbox',
      checked: fx.audio.enabled,
      enabled: !s.fxBlocked,
      click: () => updateSettings({ mediaFx: { ...fx, audio: { ...fx.audio, enabled: !fx.audio.enabled } } })
    },
    {
      label: 'Stimmen-Booster',
      type: 'checkbox',
      checked: fx.audio.enabled && fx.audio.voice > 0,
      enabled: !s.fxBlocked,
      click: () => {
        const on = !(fx.audio.enabled && fx.audio.voice > 0)
        updateSettings({ mediaFx: { ...fx, audio: { ...fx.audio, enabled: on || fx.audio.enabled, voice: on ? 0.6 : 0 } } })
      }
    },
    {
      label: 'Bildverbesserung',
      type: 'checkbox',
      checked: fx.video.enabled,
      click: () => updateSettings({ mediaFx: { ...fx, video: { ...fx.video, enabled: !fx.video.enabled, contrast: fx.video.enabled ? fx.video.contrast : Math.max(fx.video.contrast, 1.08), saturation: fx.video.enabled ? fx.video.saturation : Math.max(fx.video.saturation, 1.12), sharpen: fx.video.enabled ? fx.video.sharpen : Math.max(fx.video.sharpen, 0.25) } } })
    },
    { type: 'separator' },
    { label: 'Tipp: Shift + Rechtsklick zeigt das Menü der Webseite', enabled: false },
    { type: 'separator' }
  ]
}

function attachContextMenu(contents: WebContents): void {
  contents.on('context-menu', async (_e, params) => {
    const template: Electron.MenuItemConstructorOptions[] = []
    // Rechtsklick auf ein Video? (der Medien-Helfer in der Seite hat es sich gemerkt)
    const frame = params.frame
    if (frame && !frame.detached) {
      const s = await frameCommand(frame, { type: 'context' })
      if (s && s.count > 0) template.push(...videoMenu(contents, frame, s))
    }
    const openTab = (req: OpenTabRequest): void => openTabFrom(contents, req)
    if (params.linkURL) {
      template.push(
        { label: 'Link in neuem Tab öffnen', click: () => openTab({ url: params.linkURL, background: true }) },
        {
          label: 'Link in Inkognito-Fenster öffnen',
          click: () => createWindow({ incognito: true, url: params.linkURL })
        },
        { label: 'Link-Adresse kopieren', click: () => clipboard.writeText(params.linkURL) },
        { type: 'separator' }
      )
    }
    if (params.mediaType === 'image' && params.srcURL) {
      template.push(
        { label: 'Bild in neuem Tab öffnen', click: () => openTab({ url: params.srcURL, background: true }) },
        { label: 'Bildadresse kopieren', click: () => clipboard.writeText(params.srcURL) },
        { type: 'separator' }
      )
    }
    if (params.selectionText) {
      const q = params.selectionText.trim().slice(0, 200)
      template.push(
        { role: 'copy', label: 'Kopieren' },
        {
          label: `Google-Suche nach „${q.length > 30 ? `${q.slice(0, 30)}…` : q}“`,
          click: () => openTab({ url: `https://www.google.com/search?q=${encodeURIComponent(q)}` })
        },
        { type: 'separator' }
      )
    }
    if (params.isEditable) {
      template.push(
        { role: 'cut', label: 'Ausschneiden' },
        { role: 'copy', label: 'Kopieren' },
        { role: 'paste', label: 'Einfügen' },
        { role: 'selectAll', label: 'Alles auswählen' },
        { type: 'separator' }
      )
    }
    template.push(
      { label: 'Zurück', enabled: contents.navigationHistory.canGoBack(), click: () => contents.navigationHistory.goBack() },
      { label: 'Vorwärts', enabled: contents.navigationHistory.canGoForward(), click: () => contents.navigationHistory.goForward() },
      { label: 'Neu laden', click: () => contents.reload() },
      { type: 'separator' },
      { label: 'Untersuchen', click: () => contents.inspectElement(params.x, params.y) }
    )
    Menu.buildFromTemplate(template).popup()
  })
}

// ---------------------------------------------------------------------------
// Globale Behandlung aller WebContents (Fenster, Webviews, Popups)
// ---------------------------------------------------------------------------
app.on('web-contents-created', (_event, contents) => {
  // UA auch pro WebContents bereinigen (deckt jede Instanz ab)
  contents.setUserAgent(sanitizeUserAgent(CHROME_USER_AGENT, app.getName()))

  // Fremde Webview-Konfigurationen verhindern (gilt für das Hauptfenster)
  contents.on('will-attach-webview', (event, webPreferences, params) => {
    delete (webPreferences as { preload?: string }).preload
    webPreferences.nodeIntegration = false
    webPreferences.nodeIntegrationInSubFrames = false
    webPreferences.contextIsolation = true
    webPreferences.sandbox = true
    webPreferences.webSecurity = true
    webPreferences.allowRunningInsecureContent = false
    if (!isAllowedPartition(params.partition)) {
      event.preventDefault()
      return
    }
    // Inkognito-Partitionen nur im eigenen Inkognito-Fenster zulassen
    const host = BrowserWindow.fromWebContents(contents)
    if (isIncognitoPartition(params.partition) && incognitoOf.get(host?.id ?? -1) !== params.partition) {
      event.preventDefault()
      return
    }
    getBrowsingSession(params.partition)
    if (params.src && !/^(https?|about|file):/i.test(params.src)) event.preventDefault()
  })

  if (contents.getType() !== 'webview' && contents.getType() !== 'window') return
  // Die UI läuft in der Default-Session; Popups aus Webviews erben die Partition des Tabs
  if (contents.session === session.defaultSession) return

  configureBrowsingSession(contents.session, isIncognitoPartition(partitionOf(contents.session)))
  attachShortcuts(contents)
  attachContextMenu(contents)
  darkMode.attach(contents)
  attachLoginIdentity(contents)
  watchPage(contents)

  // Popups / target=_blank: normale Links → neuer Tab, echte Popups (OAuth etc.) → Fenster
  contents.setWindowOpenHandler(({ url, disposition }) => {
    if (!/^https?:/i.test(url) && url !== 'about:blank') {
      return { action: 'deny' }
    }
    if (disposition === 'new-window') {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 720,
          autoHideMenuBar: true,
          backgroundColor: '#0f1115',
          webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
        }
      }
    }
    openTabFrom(contents, { url, background: disposition === 'background-tab' })
    return { action: 'deny' }
  })

  // Adblock-Zähler bei neuer Hauptnavigation zurücksetzen
  const id = contents.id
  contents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) adBlocker.resetCount(id)
  })
  contents.once('destroyed', () => adBlocker.forget(id))

  // Externe Protokolle (mailto:, tel:, …) an das System übergeben
  contents.on('will-navigate', (event, url) => {
    if (/^(mailto|tel|sms|ms-[a-z-]+):/i.test(url)) {
      event.preventDefault()
      void shell.openExternal(url)
    }
  })
})

// ---------------------------------------------------------------------------
// Browserfenster
// ---------------------------------------------------------------------------
/** Fenster-ID → Inkognito-Partition */
const incognitoOf = new Map<number, string>()

function createWindow(opts: { incognito?: boolean; url?: string } = {}): BrowserWindow {
  const incognito = !!opts.incognito
  const partition = incognito ? newIncognitoPartition() : null
  const ref = lastFocused && !lastFocused.isDestroyed() ? lastFocused.getBounds() : null
  const bg = incognito ? '#16121f' : '#0b0d11'

  const win = new BrowserWindow({
    width: ref?.width ?? 1400,
    height: ref?.height ?? 900,
    x: ref ? ref.x + 32 : undefined,
    y: ref ? ref.y + 32 : undefined,
    minWidth: 640,
    minHeight: 420,
    show: false,
    backgroundColor: bg,
    title: incognito ? 'Bärchen Browser – Inkognito' : 'Bärchen Browser',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: bg, symbolColor: '#cbd5e1', height: 40 },
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true,
      spellcheck: false
    }
  })
  uiWindows.add(win)
  if (partition) {
    incognitoOf.set(win.id, partition)
    getBrowsingSession(partition)
  }

  attachShortcuts(win.webContents)
  win.once('ready-to-show', () => win.show())
  // Oberfläche abgestürzt (z. B. zu wenig RAM) → neu laden statt weißes Fenster
  win.webContents.on('render-process-gone', (_e, d) => {
    if (d.reason !== 'clean-exit' && !win.isDestroyed()) setTimeout(() => !win.isDestroyed() && win.reload(), 500)
  })
  win.on('focus', () => (lastFocused = win))
  win.on('closed', () => {
    uiWindows.delete(win)
    if (lastFocused === win) lastFocused = null
    // unsichtbaren KI-Helfer mit beenden, sonst bliebe das Programm offen
    if (uiWindows.size === 0) stopVision()
    if (partition) {
      incognitoOf.delete(win.id)
      void destroyIncognitoSession(partition)
    }
  })
  lastFocused = win

  // Die UI selbst darf nirgendwohin navigieren
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) win.webContents.send(IPC.tabsOpen, { url })
    return { action: 'deny' }
  })

  const query: Record<string, string> = {}
  if (partition) query.incognito = partition
  if (opts.url && /^https?:/i.test(opts.url)) query.url = opts.url
  if (!app.isPackaged && process.env['ELECTRON_RENDERER_URL']) {
    const u = new URL(process.env['ELECTRON_RENDERER_URL'])
    for (const [k, v] of Object.entries(query)) u.searchParams.set(k, v)
    void win.loadURL(u.toString())
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'), { query })
  }
  return win
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------
function uiWindowOf(event: IpcMainInvokeEvent): BrowserWindow | null {
  const win = BrowserWindow.fromWebContents(event.sender)
  return isUiWindow(win) && event.sender === win.webContents ? win : null
}

/** IPC nur von Browserfenstern annehmen; der Handler bekommt das aufrufende Fenster. */
function handle<T extends unknown[], R>(channel: string, fn: (win: BrowserWindow, ...args: T) => R | Promise<R>): void {
  ipcMain.handle(channel, (event, ...args) => {
    const win = uiWindowOf(event)
    if (!win) throw new Error('Nicht erlaubt')
    return fn(win, ...(args as T))
  })
}

const SETTINGS_KEYS = new Set<keyof Settings>([
  'homepage',
  'mapsProvider',
  'webDarkMode',
  'adblockEnabled',
  'adblockWhitelist',
  'filterLists',
  'claudeExePath',
  'geminiExePath',
  'profiles',
  'activeProfile',
  'savePasswords',
  'otpFromGmail',
  'tabSleepMinutes',
  'shieldEnabled',
  'downloadScan',
  'mailLinks',
  'mediaLinks',
  'mediaDevices',
  'mediaFx'
])

/** Schnellzugriff-Listen säubern: nur http(s), Länge begrenzt. */
function cleanLinks(v: unknown): QuickLink[] {
  if (!Array.isArray(v)) return []
  const out: QuickLink[] = []
  for (const item of v.slice(0, 40)) {
    const name = String((item as QuickLink)?.name ?? '').trim().slice(0, 80)
    const raw = String((item as QuickLink)?.url ?? '').trim().slice(0, 600)
    try {
      const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`)
      if ((url.protocol === 'https:' || url.protocol === 'http:') && name) out.push({ name, url: url.href })
    } catch {
      /* ungültig → weglassen */
    }
  }
  return out
}

/** Einstellungen prüfen, speichern und überall anwenden (Oberfläche, Webseiten). */
function updateSettings(patch: Partial<Settings>): Settings {
  const clean: Partial<Settings> = {}
  for (const [k, v] of Object.entries(patch ?? {})) {
    if (SETTINGS_KEYS.has(k as keyof Settings)) (clean as Record<string, unknown>)[k] = v
  }
  if (clean.profiles) {
    clean.profiles = [...new Set(['main', ...clean.profiles.map((p) => p.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 32)).filter(Boolean)])]
  }
  for (const k of ['mailLinks', 'mediaLinks'] as const) if (k in clean) clean[k] = cleanLinks(clean[k])
  if ('tabSleepMinutes' in clean) clean.tabSleepMinutes = Math.min(1440, Math.max(0, Math.round(Number(clean.tabSleepMinutes) || 0)))
  for (const k of ['savePasswords', 'otpFromGmail', 'shieldEnabled', 'downloadScan'] as const) if (k in clean) clean[k] = !!clean[k]
  if (clean.mapsProvider && clean.mapsProvider !== 'google' && clean.mapsProvider !== 'apple') delete clean.mapsProvider
  cleanMediaSettings(clean)
  const next = settingsStore.patch(clean)
  onMediaSettingsChanged(clean, next)
  if (clean.filterLists) void adBlocker.refresh(false)
  if (clean.webDarkMode !== undefined) darkMode.setEnabled(!!next.webDarkMode)
  for (const p of next.profiles) getBrowsingSession(p === 'main' ? 'persist:main' : `persist:profile-${p}`)
  broadcast(IPC.settingsChanged, next)
  return next
}

function registerIpc(): void {
  handle(IPC.appInfo, () => ({ version: app.getVersion(), packaged: app.isPackaged }))
  handle(IPC.appResources, () => getResourceReport())
  initPasswords({ handle, sendToHost })
  initOtp({ handle, sendToHost })
  initMemoryGuard({ handle, broadcast, sendToHost })
  shield.init({ sendToHost })
  initDownloads({
    handle,
    broadcast,
    openPdf: (contents, path) => {
      const file = pdfInfo(path)
      const win = contents ? hostWindowOf(contents) : isUiWindow(lastFocused) ? lastFocused : ([...uiWindows][0] ?? null)
      if (file && win && !win.isDestroyed()) win.webContents.send(IPC.pdfOpen, file)
    }
  })
  initPdf({ handle })
  initVision(handle)
  initRemote(handle)
  initMedia(handle)
  initSitePermissions({ handle, sendToHost })
  handle(IPC.shieldStatus, () => shield.status())
  handle(IPC.shieldAllow, (_w, id: number, url: string) => {
    const wc = webContents.fromId(Number(id))
    let target: URL
    try {
      target = new URL(String(url))
    } catch {
      return
    }
    if (!wc || !/^https?:$/.test(target.protocol)) return
    shield.allow(target.hostname)
    void wc.loadURL(target.href)
  })
  handle(IPC.settingsGet, () => settingsStore.get())
  handle(IPC.settingsSet, (_win, patch: Partial<Settings>) => updateSettings(patch))

  handle(IPC.adblockStatus, () => adBlocker.getStatus())
  handle(IPC.adblockSetEnabled, (_w, enabled: boolean) => adBlocker.setEnabled(!!enabled))
  handle(IPC.adblockToggleWhitelist, (_w, host: string) => adBlocker.toggleWhitelist(String(host)))
  handle(IPC.adblockRefresh, () => adBlocker.refresh(true))
  handle(IPC.adblockGetCount, (_w, id: number) => adBlocker.getCount(Number(id)))

  handle(IPC.extList, () => extensionManager.list())
  handle(IPC.extAdd, (win) => extensionManager.add(win))
  handle(IPC.extSetEnabled, (_w, path: string, enabled: boolean) => extensionManager.setEnabled(String(path), !!enabled))
  handle(IPC.extRemove, (_w, path: string) => extensionManager.remove(String(path)))

  const isAiApp = (a: unknown): a is AiApp => a === 'claude' || a === 'gemini'
  handle(IPC.launcherStatus, () => getLauncherStatus())
  handle(IPC.launcherLaunch, (_w, a: AiApp, forceTab?: boolean) => {
    if (!isAiApp(a)) throw new Error('Unbekannte App')
    return launch(a, !!forceTab)
  })
  handle(IPC.launcherPickExe, (win, a: AiApp) => {
    if (!isAiApp(a)) throw new Error('Unbekannte App')
    return pickExecutable(a, win)
  })

  handle(IPC.updaterGetState, () => getUpdateState())
  handle(IPC.updaterCheck, () => checkForUpdates())
  handle(IPC.updaterInstall, () => installUpdate())

  const HEX = /^#[0-9a-f]{6}$/i
  handle(IPC.windowTitleBar, (win, color: string, symbolColor: string) => {
    if (!HEX.test(String(color)) || !HEX.test(String(symbolColor))) return
    // Inkognito-Fenster behalten ihre eigene Farbe
    if (incognitoOf.has(win.id)) return
    if (process.platform === 'win32') win.setTitleBarOverlay({ color, symbolColor, height: 40 })
    win.setBackgroundColor(color)
  })
  handle(IPC.windowOpen, (_w, incognito: boolean) => {
    createWindow({ incognito: !!incognito })
  })

  handle(IPC.pinHash, (_w, pin: string) => hashPin(String(pin)))
  handle(IPC.pinVerify, (_w, pin: string, stored: string) => verifyPin(String(pin), String(stored)))

  adBlocker.onCount((webContentsId, count) => broadcast(IPC.adblockBlocked, { webContentsId, count }))
  adBlocker.onStatus((status) => broadcast(IPC.adblockStatusChanged, status))
  onUpdateState((state) => broadcast(IPC.updaterState, state))
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
registerMediaScheme()

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null)
  registerIpc()
  initSessions()
  await adBlocker.init()
  darkMode.setEnabled(settingsStore.get().webDarkMode)
  createWindow()
  initUpdater()
  initResourceMonitor()

  app.on('activate', () => {
    if (uiWindows.size === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
