import { app, net, webContents, type OnBeforeRequestListenerDetails, type WebContents } from 'electron'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { isIP } from 'node:net'
import { join } from 'node:path'
import { IPC, type ShieldStatus } from '@shared/types'
import { settingsStore } from './settings'

/**
 * Schutzschild (die „Firewall“ des Browsers):
 * 1. Bekannte Schadsoftware- und Phishing-Adressen werden blockiert – auch wenn der
 *    Werbeblocker aus ist. Listen: malware-filter (URLhaus von abuse.ch + Phishing-Liste),
 *    lokal zwischengespeichert, alle 12 Stunden erneuert.
 * 2. Heimnetz-Schutz: Webseiten aus dem Internet dürfen keine Geräte im eigenen Netz
 *    ansprechen (Router, NAS, localhost) – ein klassischer Angriffsweg.
 * 3. Fremde Protokolle (ms-msdt:, search-ms: …) werden ohnehin nie geöffnet
 *    (Berechtigung „openExternal“ ist in sessions.ts abgelehnt).
 */

const LISTS = [
  { id: 'malware', name: 'Schadsoftware (URLhaus)', url: 'https://malware-filter.gitlab.io/malware-filter/urlhaus-filter-online.txt' },
  { id: 'phishing', name: 'Phishing', url: 'https://malware-filter.gitlab.io/malware-filter/phishing-filter.txt' }
] as const
type ListId = (typeof LISTS)[number]['id']
const MAX_AGE = 12 * 60 * 60 * 1000

interface Deps {
  sendToHost: (contents: WebContents, channel: string, ...args: unknown[]) => void
}

function isPrivateHost(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase()
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.lan') || h === 'fritz.box' || h.endsWith('.fritz.box')) return true
  if (isIP(h) === 4) {
    const [a, b] = h.split('.').map(Number)
    return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127)
  }
  if (isIP(h) === 6) return h === '::1' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80')
  return false
}

class Shield {
  private hosts = new Map<string, ListId>()
  private paths = new Map<string, { prefix: string; list: ListId }[]>()
  private rules = new Map<ListId, number>()
  private updated = 0
  private blockedCount = 0
  private allowed = new Set<string>()
  private deps: Deps | null = null

  private get dir(): string {
    return join(app.getPath('userData'), 'shield')
  }

  private parse(text: string, list: ListId): number {
    let n = 0
    for (const raw of text.split('\n')) {
      const line = raw.trim()
      if (!line || line.startsWith('!') || line.startsWith('#') || line.startsWith('[')) continue
      // zwei Formate in den Listen: "||host/pfad^$all" und reine Hostnamen
      const rule = (line.startsWith('||') ? line.slice(2) : line).replace(/\$.*$/, '').replace(/\^$/, '').replace(/&amp;/g, '&').toLowerCase()
      if (!line.startsWith('||') && !/^[a-z0-9.-]+$/.test(rule)) continue
      if (!rule) continue
      const slash = rule.indexOf('/')
      if (slash < 0) this.hosts.set(rule, list)
      else {
        const host = rule.slice(0, slash)
        const arr = this.paths.get(host) ?? []
        arr.push({ prefix: rule, list })
        this.paths.set(host, arr)
      }
      n++
    }
    return n
  }

  private loadCache(): void {
    this.hosts.clear()
    this.paths.clear()
    for (const l of LISTS) {
      const file = join(this.dir, `${l.id}.txt`)
      if (!existsSync(file)) continue
      this.rules.set(l.id, this.parse(readFileSync(file, 'utf8'), l.id))
      this.updated = Math.max(this.updated, statSync(file).mtimeMs)
    }
  }

  async refresh(force = false): Promise<void> {
    mkdirSync(this.dir, { recursive: true })
    let changed = false
    for (const l of LISTS) {
      const file = join(this.dir, `${l.id}.txt`)
      if (!force && existsSync(file) && Date.now() - statSync(file).mtimeMs < MAX_AGE) continue
      try {
        const res = await net.fetch(l.url, { cache: 'no-store' })
        if (!res.ok) continue
        const text = await res.text()
        if (text.length > 1000) {
          writeFileSync(file, text, 'utf8')
          changed = true
        }
      } catch {
        /* offline – alte Liste bleibt aktiv */
      }
    }
    if (changed || !this.hosts.size) this.loadCache()
  }

  init(deps: Deps): void {
    this.deps = deps
    this.loadCache()
    void this.refresh()
    setInterval(() => void this.refresh(), MAX_AGE).unref()
  }

  status(): ShieldStatus {
    return {
      enabled: settingsStore.get().shieldEnabled,
      lists: LISTS.map((l) => ({ id: l.id, name: l.name, rules: this.rules.get(l.id) ?? 0 })),
      updated: this.updated,
      blocked: this.blockedCount
    }
  }

  private lookup(url: URL): ListId | null {
    const host = url.hostname.toLowerCase()
    let h = host
    while (h) {
      const hit = this.hosts.get(h)
      if (hit) return hit
      const dot = h.indexOf('.')
      if (dot < 0) break
      h = h.slice(dot + 1)
    }
    const paths = this.paths.get(host)
    if (paths) {
      const full = (host + url.pathname + url.search).toLowerCase()
      for (const p of paths) if (full.startsWith(p.prefix)) return p.list
    }
    return null
  }

  /** Nutzer hat „Trotzdem öffnen“ gewählt – gilt bis zum Neustart. */
  allow(host: string): void {
    this.allowed.add(host.toLowerCase())
  }

  /** true = Anfrage abbrechen. Wird vom Werbeblocker-Hook als Erstes aufgerufen. */
  check(details: OnBeforeRequestListenerDetails): boolean {
    if (!settingsStore.get().shieldEnabled) return false
    let url: URL
    try {
      url = new URL(details.url)
    } catch {
      return false
    }
    if (!/^(https?|wss?):$/.test(url.protocol)) return false
    const main = details.resourceType === 'mainFrame'

    // 1. Schadsoftware / Phishing
    const hit = this.allowed.has(url.hostname.toLowerCase()) ? null : this.lookup(url)
    if (hit) {
      this.blockedCount++
      const wc = details.webContents ?? (details.webContentsId ? webContents.fromId(details.webContentsId) : undefined)
      if (main && wc) this.deps?.sendToHost(wc, IPC.tabsProblem, { webContentsId: wc.id, kind: hit, url: details.url })
      return true
    }

    // 2. Heimnetz-Schutz: öffentliche Seite → privates Netz
    if (!main && isPrivateHost(url.hostname)) {
      let pageHost = ''
      try {
        const wc = details.webContents ?? (details.webContentsId ? webContents.fromId(details.webContentsId) : undefined)
        pageHost = new URL(wc?.getURL() || details.referrer).hostname
      } catch {
        return false
      }
      if (pageHost && !isPrivateHost(pageHost)) {
        this.blockedCount++
        return true
      }
    }
    return false
  }
}

export const shield = new Shield()
