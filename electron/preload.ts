import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { IPC, type BrowserAPI } from '@shared/types'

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
    info: () => ipcRenderer.invoke(IPC.appInfo)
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
    onShortcut: (cb) => subscribe(IPC.tabsShortcut, cb)
  }
}

contextBridge.exposeInMainWorld('browser', api)
