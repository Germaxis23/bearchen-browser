import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import { IPC, WEB_IPC, type BrowserAPI } from '@shared/types'

/**
 * Typisierte, minimale Brücke zur UI. Es werden ausschließlich einzelne Funktionen
 * freigegeben – niemals ipcRenderer selbst.
 */

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_e: IpcRendererEvent, payload: T): void => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

/** Inkognito-Fenster bekommen ihre Partition als URL-Parameter vom Main-Process. */
function incognitoPartition(): string | null {
  const value = new URLSearchParams((globalThis as { location?: { search: string } }).location?.search ?? '').get('incognito') ?? ''
  return /^incognito-[a-f0-9]{16}$/.test(value) ? value : null
}

const api: BrowserAPI = {
  platform: process.platform,
  app: {
    info: () => ipcRenderer.invoke(IPC.appInfo),
    resources: () => ipcRenderer.invoke(IPC.appResources)
  },
  settings: {
    get: () => ipcRenderer.invoke(IPC.settingsGet),
    set: (patch) => ipcRenderer.invoke(IPC.settingsSet, patch),
    onChanged: (cb) => subscribe(IPC.settingsChanged, cb)
  },
  adblock: {
    getStatus: () => ipcRenderer.invoke(IPC.adblockStatus),
    setEnabled: (enabled) => ipcRenderer.invoke(IPC.adblockSetEnabled, enabled),
    toggleWhitelist: (host) => ipcRenderer.invoke(IPC.adblockToggleWhitelist, host),
    refreshLists: () => ipcRenderer.invoke(IPC.adblockRefresh),
    getCount: (id) => ipcRenderer.invoke(IPC.adblockGetCount, id),
    onBlocked: (cb) => subscribe(IPC.adblockBlocked, cb),
    onStatus: (cb) => subscribe(IPC.adblockStatusChanged, cb)
  },
  extensions: {
    list: () => ipcRenderer.invoke(IPC.extList),
    add: () => ipcRenderer.invoke(IPC.extAdd),
    setEnabled: (path, enabled) => ipcRenderer.invoke(IPC.extSetEnabled, path, enabled),
    remove: (path) => ipcRenderer.invoke(IPC.extRemove, path)
  },
  launcher: {
    status: () => ipcRenderer.invoke(IPC.launcherStatus),
    launch: (app, forceTab) => ipcRenderer.invoke(IPC.launcherLaunch, app, forceTab),
    pickExe: (app) => ipcRenderer.invoke(IPC.launcherPickExe, app)
  },
  updater: {
    getState: () => ipcRenderer.invoke(IPC.updaterGetState),
    check: () => ipcRenderer.invoke(IPC.updaterCheck),
    install: () => ipcRenderer.invoke(IPC.updaterInstall),
    onState: (cb) => subscribe(IPC.updaterState, cb)
  },
  passwords: {
    list: () => ipcRenderer.invoke(IPC.pwList),
    reveal: (id) => ipcRenderer.invoke(IPC.pwReveal, id),
    remove: (id) => ipcRenderer.invoke(IPC.pwRemove, id),
    removeNever: (site) => ipcRenderer.invoke(IPC.pwRemoveNever, site),
    respond: (wcId, action) => ipcRenderer.invoke(IPC.pwRespond, wcId, action),
    fill: (wcId, id) => ipcRenderer.invoke(IPC.pwFill, wcId, id)
  },
  otp: {
    fill: (wcId) => ipcRenderer.invoke(IPC.otpFill, wcId),
    dismiss: (wcId) => ipcRenderer.invoke(IPC.otpDismiss, wcId)
  },
  prompts: {
    onShow: (cb) => subscribe(IPC.promptShow, cb),
    onClear: (cb) => subscribe(IPC.promptClear, cb)
  },
  pin: {
    hash: (pin) => ipcRenderer.invoke(IPC.pinHash, pin),
    verify: (pin, stored) => ipcRenderer.invoke(IPC.pinVerify, pin, stored)
  },
  window: {
    setTitleBarColors: (color, symbolColor) => ipcRenderer.invoke(IPC.windowTitleBar, color, symbolColor),
    open: (incognito) => ipcRenderer.invoke(IPC.windowOpen, incognito),
    incognitoPartition: incognitoPartition()
  },
  tabs: {
    onOpen: (cb) => subscribe(IPC.tabsOpen, cb),
    onShortcut: (cb) => subscribe(IPC.tabsShortcut, cb),
    onProblem: (cb) => subscribe(IPC.tabsProblem, cb),
    recover: (id) => ipcRenderer.invoke(IPC.tabsRecover, id)
  },
  downloads: {
    list: () => ipcRenderer.invoke(IPC.downloadsList),
    onChanged: (cb) => subscribe(IPC.downloadsChanged, cb),
    open: (id) => ipcRenderer.invoke(IPC.downloadsOpen, id),
    show: (id) => ipcRenderer.invoke(IPC.downloadsShow, id),
    cancel: (id) => ipcRenderer.invoke(IPC.downloadsCancel, id),
    remove: (id) => ipcRenderer.invoke(IPC.downloadsDelete, id),
    clear: () => ipcRenderer.invoke(IPC.downloadsClear)
  },
  archive: {
    extract: (id) => ipcRenderer.invoke(IPC.archiveExtract, id),
    pickExtract: () => ipcRenderer.invoke(IPC.archivePickExtract),
    pickCreate: (mode, format) => ipcRenderer.invoke(IPC.archivePickCreate, mode, format)
  },
  remote: {
    list: () => ipcRenderer.invoke(IPC.remoteList),
    save: (c) => ipcRenderer.invoke(IPC.remoteSave, c),
    remove: (id) => ipcRenderer.invoke(IPC.remoteDelete, id),
    pickKey: () => ipcRenderer.invoke(IPC.remotePickKey),
    rdp: (id) => ipcRenderer.invoke(IPC.remoteRdp, id),
    vnc: (id) => ipcRenderer.invoke(IPC.vncOpen, id),
    sshConnect: (id, cols, rows, secret) => ipcRenderer.invoke(IPC.sshConnect, id, cols, rows, secret),
    sshInput: (sid, data) => ipcRenderer.send(IPC.sshInput, sid, data),
    sshResize: (sid, cols, rows) => ipcRenderer.send(IPC.sshResize, sid, cols, rows),
    sshHostKey: (sid, ok) => ipcRenderer.invoke(IPC.sshHostKey, sid, ok),
    sshForgetHost: (id) => ipcRenderer.invoke(IPC.sshForgetHost, id),
    sshClose: (sid) => ipcRenderer.invoke(IPC.sshClose, sid),
    onSsh: (cb) => subscribe(IPC.sshEvent, cb)
  },
  media: {
    command: (id, cmd) => ipcRenderer.invoke(IPC.mediaCommand, id, cmd),
    pickFiles: () => ipcRenderer.invoke(IPC.mediaPick),
    fileUrl: (path) => ipcRenderer.invoke(IPC.mediaFileUrl, path),
    pathFor: (file) => webUtils.getPathForFile(file),
    openExternal: (path) => ipcRenderer.invoke(IPC.mediaOpenExternal, path)
  },
  pdf: {
    pick: (multi) => ipcRenderer.invoke(IPC.pdfPick, !!multi),
    read: (path) => ipcRenderer.invoke(IPC.pdfRead, path),
    save: (bytes, suggestedName, path, saveAs) => ipcRenderer.invoke(IPC.pdfSave, bytes, suggestedName, path, !!saveAs),
    saveMany: (files) => ipcRenderer.invoke(IPC.pdfSaveMany, files),
    pickImages: (multi) => ipcRenderer.invoke(IPC.pdfPickImages, !!multi),
    asset: (kind, filename) => ipcRenderer.invoke(IPC.pdfAsset, kind, filename),
    info: (path) => ipcRenderer.invoke(IPC.pdfInfo, path),
    onOpen: (cb) => subscribe(IPC.pdfOpen, cb),
    signatures: {
      list: () => ipcRenderer.invoke(IPC.pdfSignatures),
      save: (name, dataUrl) => ipcRenderer.invoke(IPC.pdfSignatureSave, name, dataUrl),
      remove: (id) => ipcRenderer.invoke(IPC.pdfSignatureRemove, id)
    }
  },
  cameraBackgrounds: {
    list: () => ipcRenderer.invoke(IPC.camBgList),
    add: () => ipcRenderer.invoke(IPC.camBgAdd),
    remove: (id) => ipcRenderer.invoke(IPC.camBgRemove, id)
  },
  permissions: {
    respond: (id, allow, remember) => ipcRenderer.invoke(IPC.permRespond, id, allow, remember),
    list: () => ipcRenderer.invoke(IPC.permList),
    remove: (origin, kind) => ipcRenderer.invoke(IPC.permRemove, origin, kind)
  },
  shield: {
    status: () => ipcRenderer.invoke(IPC.shieldStatus),
    allow: (id, url) => ipcRenderer.invoke(IPC.shieldAllow, id, url)
  },
  memory: {
    onPressure: (cb) => subscribe(IPC.memoryPressure, cb)
  }
}

contextBridge.exposeInMainWorld('browser', api)
// KI-Bildhelfer für die Kamera-Vorschau in den Einstellungen
bridgeVision()

/**
 * Brücke zum KI-Bildhelfer (Kamera-Verbesserung): der Medien-Helfer in der Hauptwelt bittet per
 * window.postMessage({ baerchenVision: 'want' }) um eine Verbindung, der Hauptprozess schickt einen
 * MessagePort, der hier in die Hauptwelt weitergereicht wird (Ports passen nicht über die contextBridge).
 * Absichtlich hier statt in einer gemeinsamen Datei: abgeschottete Preloads können keine geteilten Chunks laden.
 */
function bridgeVision(): void {
  let last = 0
  window.addEventListener('message', (ev) => {
    if (ev.source !== window || (ev.data as { baerchenVision?: string })?.baerchenVision !== 'want') return
    const now = Date.now()
    if (now - last < 1000) return
    last = now
    ipcRenderer.send(WEB_IPC.visionWant)
  })
  ipcRenderer.on(WEB_IPC.visionPort, (e) => {
    const port = e.ports[0]
    if (port) window.postMessage({ baerchenVisionPort: true }, '*', [port])
  })
}
