import { app } from 'electron'
import { readdir, stat } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'
import type { ResourceReport, ResourceSample } from '@shared/types'
import { JsonStore } from './store'

/**
 * Misst den Verbrauch des Browsers:
 * - RAM: Summe des Arbeitsspeichers aller eigenen Prozesse (app.getAppMetrics), alle 30 s.
 * - Festplatte: Größe des Datenordners (userData), alle 5 min – Ordner-Scans sind teurer.
 * Verlauf der letzten 7 Stunden (1 Punkt pro Minute) liegt in userData/resource-history.json,
 * damit er einen Neustart übersteht. Nichts davon verlässt den Rechner.
 */

const HISTORY_MS = 7 * 60 * 60 * 1000
const RAM_INTERVAL = 30_000
const DISK_INTERVAL = 5 * 60_000
const SAMPLE_INTERVAL = 60_000

const TYPE_LABEL: Record<string, string> = {
  Browser: 'Hauptprozess',
  Tab: 'Tabs & Oberfläche',
  GPU: 'Grafik (GPU)',
  Utility: 'Hilfsprozesse'
}

let store: JsonStore<ResourceSample[]> | null = null
let ramTotal = 0
let ramByType: { label: string; bytes: number }[] = []
let disk: { total: number; parts: { label: string; bytes: number }[]; measuredAt: number } | null = null
let installBytes: number | null = null
let diskBusy: Promise<void> | null = null

function sampleRam(): void {
  const groups = new Map<string, number>()
  let total = 0
  for (const m of app.getAppMetrics()) {
    const bytes = (m.memory.workingSetSize ?? 0) * 1024 // Electron liefert KB
    total += bytes
    const label = TYPE_LABEL[m.type] ?? 'Hilfsprozesse'
    groups.set(label, (groups.get(label) ?? 0) + bytes)
  }
  ramTotal = total
  ramByType = [...groups].map(([label, bytes]) => ({ label, bytes })).sort((a, b) => b.bytes - a.bytes)
}

/** Größe aller Dateien unter `dir`, gruppiert über `classify` (relativer Pfad → Kategorie). */
async function folderSize(dir: string, classify?: (rel: string) => string): Promise<Map<string, number>> {
  const sizes = new Map<string, number>()
  let entries: string[]
  try {
    entries = (await readdir(dir, { recursive: true, withFileTypes: true }))
      .filter((e) => e.isFile())
      .map((e) => join(e.parentPath, e.name))
  } catch {
    return sizes
  }
  // in kleinen Paketen, damit der Hauptprozess nicht blockiert
  for (let i = 0; i < entries.length; i += 200) {
    const batch = await Promise.all(entries.slice(i, i + 200).map((f) => stat(f).then((s) => [f, s.size] as const, () => [f, 0] as const)))
    for (const [file, size] of batch) {
      const key = classify ? classify(relative(dir, file)) : 'all'
      sizes.set(key, (sizes.get(key) ?? 0) + size)
    }
  }
  return sizes
}

function classifyUserData(rel: string): string {
  const parts = rel.split(sep).map((p) => p.toLowerCase())
  if (parts.some((p) => p.includes('cache'))) return 'Cache'
  if (parts[0] === 'filters') return 'Werbeblocker-Filterlisten'
  if (parts[0] === 'partitions' || parts.some((p) => ['local storage', 'indexeddb', 'session storage', 'service worker', 'network', 'cookies', 'webstorage'].includes(p)))
    return 'Webseiten-Daten (Logins, Speicher)'
  return 'Einstellungen & Sonstiges'
}

async function measureDisk(): Promise<void> {
  if (diskBusy) return diskBusy
  diskBusy = (async () => {
    const sizes = await folderSize(app.getPath('userData'), classifyUserData)
    const parts = [...sizes].map(([label, bytes]) => ({ label, bytes })).sort((a, b) => b.bytes - a.bytes)
    disk = { total: parts.reduce((s, p) => s + p.bytes, 0), parts, measuredAt: Date.now() }
    if (installBytes === null) {
      // Programmordner ändert sich nur bei Updates – einmal pro Start messen
      installBytes = (await folderSize(dirname(app.getPath('exe')))).get('all') ?? 0
    }
  })().finally(() => {
    diskBusy = null
  })
  return diskBusy
}

function pushSample(): void {
  if (!store || !disk) return
  const now = Date.now()
  const history = store.get().filter((s) => now - s.t <= HISTORY_MS)
  history.push({ t: now, ram: ramTotal, disk: disk.total })
  store.set(history)
}

export function initResourceMonitor(): void {
  store = new JsonStore<ResourceSample[]>('resource-history', [])
  sampleRam()
  void measureDisk().then(pushSample)
  setInterval(sampleRam, RAM_INTERVAL).unref()
  setInterval(() => void measureDisk(), DISK_INTERVAL).unref()
  setInterval(pushSample, SAMPLE_INTERVAL).unref()
}

export async function getResourceReport(): Promise<ResourceReport> {
  sampleRam()
  if (!disk) await measureDisk()
  const now = Date.now()
  return {
    now,
    ram: { total: ramTotal, byType: ramByType },
    disk: { total: disk?.total ?? 0, parts: disk?.parts ?? [], measuredAt: disk?.measuredAt ?? now, install: installBytes ?? 0 },
    history: (store?.get() ?? []).filter((s) => now - s.t <= HISTORY_MS),
    intervalMs: SAMPLE_INTERVAL
  }
}
