import { app, net, webContents, type Session } from 'electron'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AdblockStatus, FilterListStatus } from '@shared/types'
import { FilterEngine, registrableDomain, type RequestType } from './filterEngine'
import { settingsStore } from './settings'
import { shield } from './shield'

/**
 * Netzwerk-Werbeblocker (Main-Process).
 *
 * - Blockiert ausschließlich über session.webRequest.onBeforeRequest – keine Script-
 *   oder CSS-Injektion in Seiten, dadurch kaum Angriffsfläche für Anti-Adblock-Skripte.
 * - Filterlisten werden im userData/filters-Ordner gecacht und alle 4 Tage erneuert.
 * - Hauptdokumente (Navigationen) werden nie blockiert.
 * - Whitelist pro Domain (inkl. Subdomains).
 */

const LIST_MAX_AGE_MS = 4 * 24 * 60 * 60 * 1000

/** Mini-Fallback, falls noch keine Liste geladen werden konnte (z. B. offline beim 1. Start). */
const FALLBACK_RULES = [
  '||doubleclick.net^',
  '||googlesyndication.com^',
  '||googleadservices.com^',
  '||adservice.google.com^',
  '||amazon-adsystem.com^',
  '||adnxs.com^',
  '||taboola.com^',
  '||outbrain.com^',
  '||criteo.com^',
  '||scorecardresearch.com^'
]

const RESOURCE_TYPE_MAP: Record<string, RequestType | 'main'> = {
  mainFrame: 'main',
  subFrame: 'subdocument',
  stylesheet: 'stylesheet',
  script: 'script',
  image: 'image',
  font: 'font',
  object: 'object',
  xhr: 'xmlhttprequest',
  ping: 'ping',
  cspReport: 'ping',
  media: 'media',
  webSocket: 'websocket',
  other: 'other'
}

type CountListener = (webContentsId: number, count: number) => void
type StatusListener = (status: AdblockStatus) => void

class AdBlocker {
  private engine = new FilterEngine()
  private listStatus = new Map<string, FilterListStatus>()
  private counts = new Map<number, number>()
  private pendingEmit = new Map<number, NodeJS.Timeout>()
  private sessions = new WeakSet<Session>()
  private loading = false
  private countListener: CountListener | null = null
  private statusListener: StatusListener | null = null

  private get dir(): string {
    return join(app.getPath('userData'), 'filters')
  }

  onCount(listener: CountListener): void {
    this.countListener = listener
  }

  onStatus(listener: StatusListener): void {
    this.statusListener = listener
  }

  /** Lädt gecachte Listen sofort und aktualisiert veraltete im Hintergrund. */
  async init(): Promise<void> {
    mkdirSync(this.dir, { recursive: true })
    this.rebuildFromCache()
    void this.refresh(false)
  }

  private cachePath(id: string): string {
    return join(this.dir, `${id}.txt`)
  }

  private rebuildFromCache(): void {
    const engine = new FilterEngine()
    let anyLoaded = false
    const { filterLists } = settingsStore.get()
    this.listStatus.clear()
    for (const list of filterLists) {
      const file = this.cachePath(list.id)
      const status: FilterListStatus = { id: list.id, name: list.name, enabled: list.enabled, rules: 0, updatedAt: null }
      if (existsSync(file)) {
        status.updatedAt = statSync(file).mtimeMs
        if (list.enabled) {
          status.rules = engine.addList(readFileSync(file, 'utf8'))
          anyLoaded = true
        }
      }
      this.listStatus.set(list.id, status)
    }
    if (!anyLoaded) engine.addList(FALLBACK_RULES.join('\n'))
    this.engine = engine
    this.emitStatus()
  }

  /** Lädt Filterlisten herunter. force = auch aktuelle Listen erneuern. */
  async refresh(force = true): Promise<AdblockStatus> {
    if (this.loading) return this.getStatus()
    this.loading = true
    this.emitStatus()
    const { filterLists } = settingsStore.get()
    let changed = false
    await Promise.all(
      filterLists
        .filter((l) => l.enabled)
        .map(async (list) => {
          const file = this.cachePath(list.id)
          const fresh = existsSync(file) && Date.now() - statSync(file).mtimeMs < LIST_MAX_AGE_MS
          if (fresh && !force) return
          try {
            // net.fetch nutzt die Default-Session, die selbst nicht gefiltert wird.
            const res = await net.fetch(list.url, { cache: 'no-store' })
            if (!res.ok) throw new Error(`HTTP ${res.status}`)
            const text = await res.text()
            if (text.length < 100) throw new Error('Liste leer')
            writeFileSync(file, text, 'utf8')
            changed = true
          } catch (err) {
            const st = this.listStatus.get(list.id)
            if (st) st.error = (err as Error).message
            console.warn(`[adblock] ${list.name} konnte nicht geladen werden:`, err)
          }
        })
    )
    this.loading = false
    if (changed) this.rebuildFromCache()
    else this.emitStatus()
    return this.getStatus()
  }

  getStatus(): AdblockStatus {
    const s = settingsStore.get()
    return {
      enabled: s.adblockEnabled,
      totalRules: this.engine.size,
      loading: this.loading,
      lists: [...this.listStatus.values()],
      whitelist: s.adblockWhitelist
    }
  }

  private emitStatus(): void {
    this.statusListener?.(this.getStatus())
  }

  setEnabled(enabled: boolean): AdblockStatus {
    settingsStore.patch({ adblockEnabled: enabled })
    this.emitStatus()
    return this.getStatus()
  }

  toggleWhitelist(host: string): AdblockStatus {
    const domain = registrableDomain(host.toLowerCase().replace(/^www\./, ''))
    const list = new Set(settingsStore.get().adblockWhitelist)
    if (list.has(domain)) list.delete(domain)
    else list.add(domain)
    settingsStore.patch({ adblockWhitelist: [...list].sort() })
    this.emitStatus()
    return this.getStatus()
  }

  private isWhitelisted(pageHost: string): boolean {
    return settingsStore.get().adblockWhitelist.some((d) => pageHost === d || pageHost.endsWith(`.${d}`))
  }

  getCount(webContentsId: number): number {
    return this.counts.get(webContentsId) ?? 0
  }

  /** Zähler zurücksetzen, z. B. bei neuer Hauptnavigation eines Tabs. */
  resetCount(webContentsId: number): void {
    this.counts.set(webContentsId, 0)
    this.countListener?.(webContentsId, 0)
  }

  forget(webContentsId: number): void {
    this.counts.delete(webContentsId)
  }

  private bump(webContentsId: number): void {
    this.counts.set(webContentsId, (this.counts.get(webContentsId) ?? 0) + 1)
    if (this.pendingEmit.has(webContentsId)) return
    // gedrosselt an die UI melden
    this.pendingEmit.set(
      webContentsId,
      setTimeout(() => {
        this.pendingEmit.delete(webContentsId)
        this.countListener?.(webContentsId, this.counts.get(webContentsId) ?? 0)
      }, 250)
    )
  }

  /** Hängt den Blocker an eine Browsing-Session (einmalig pro Session). */
  attach(ses: Session): void {
    if (this.sessions.has(ses)) return
    this.sessions.add(ses)

    ses.webRequest.onBeforeRequest((details, callback) => {
      // Schutzschild zuerst – gilt auch bei ausgeschaltetem Werbeblocker
      if (shield.check(details)) return callback({ cancel: true })
      if (!settingsStore.get().adblockEnabled) return callback({})
      const type = RESOURCE_TYPE_MAP[details.resourceType] ?? 'other'
      if (type === 'main') return callback({})
      let url: URL
      try {
        url = new URL(details.url)
      } catch {
        return callback({})
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:' && url.protocol !== 'ws:' && url.protocol !== 'wss:') {
        return callback({})
      }

      let pageUrl = details.referrer
      try {
        const wc = details.webContents ?? (details.webContentsId ? webContents.fromId(details.webContentsId) : undefined)
        const current = wc?.getURL()
        if (current) pageUrl = current
      } catch {
        /* WebContents bereits zerstört */
      }
      let pageHost = ''
      try {
        pageHost = pageUrl ? new URL(pageUrl).hostname : ''
      } catch {
        /* ignore */
      }
      if (pageHost && this.isWhitelisted(pageHost)) return callback({})

      const host = url.hostname
      const thirdParty = pageHost ? registrableDomain(host) !== registrableDomain(pageHost) : true
      const blocked = this.engine.shouldBlock({
        url: details.url,
        lowerUrl: details.url.toLowerCase(),
        host,
        type,
        pageHost,
        thirdParty
      })
      if (blocked && details.webContentsId) this.bump(details.webContentsId)
      callback(blocked ? { cancel: true } : {})
    })
  }
}

export const adBlocker = new AdBlocker()
