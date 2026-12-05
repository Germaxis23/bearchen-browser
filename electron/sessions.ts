import { join } from 'node:path'
import { session, type Session } from 'electron'
import { randomBytes } from 'node:crypto'
import { partitionForProfile } from '@shared/types'
import { adBlocker } from './adblocker'
import { attachDownloads } from './downloads'
import { extensionManager } from './extensions'
import { settingsStore } from './settings'
import { requestMediaPermission } from './sitePermissions'
import { applyChromeIdentity } from './useragent'

/**
 * Browsing-Sessions:
 * - "persist:main" plus optionale Profile ("persist:profile-<name>") – Cookies, Logins,
 *   LocalStorage und Cache bleiben auf der Festplatte (wie ein Chrome-Profil).
 * - Inkognito ("incognito-<zufall>") – ohne "persist:" liegt alles nur im Arbeitsspeicher;
 *   jedes Inkognito-Fenster bekommt eine eigene, frische Session. Keine Erweiterungen.
 */

const configured = new WeakSet<Session>()
const partitions = new WeakMap<Session, string>()

const INCOGNITO_RE = /^incognito-[a-f0-9]{16}$/

/** Erlaubte Partitionen für <webview>-Tags (Schutz gegen beliebige Partitionen). */
export function isAllowedPartition(partition: string | undefined): partition is string {
  return !!partition && (/^persist:(main|profile-[a-z0-9_-]{1,32})$/i.test(partition) || INCOGNITO_RE.test(partition))
}

export function isIncognitoPartition(partition: string | undefined): boolean {
  return !!partition && INCOGNITO_RE.test(partition)
}

export function newIncognitoPartition(): string {
  return `incognito-${randomBytes(8).toString('hex')}`
}

export function partitionOf(ses: Session): string | undefined {
  return partitions.get(ses)
}

export function configureBrowsingSession(ses: Session, incognito = false): Session {
  if (configured.has(ses)) return ses
  configured.add(ses)

  applyChromeIdentity(ses)
  adBlocker.attach(ses)
  attachDownloads(ses)
  // Passwort-/Einmalcode-Helfer in jeder Webseite (isolierte Welt, siehe webPreload.ts)
  ses.registerPreloadScript({ type: 'frame', id: 'baerchen-web', filePath: join(__dirname, '../preload/webview.js') })
  if (!incognito) void extensionManager.attach(ses)

  // Berechtigungen: sinnvolle Defaults; Kamera/Mikrofon nur nach deiner Zustimmung
  const allowed = new Set(['fullscreen', 'clipboard-sanitized-write', 'notifications', 'geolocation', 'pointerLock', 'window-management'])
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    if (permission === 'media') {
      const d = details as Electron.MediaAccessPermissionRequest
      return requestMediaPermission(wc, d.requestingUrl, d.mediaTypes ?? [], incognito, callback)
    }
    callback(allowed.has(permission))
  })

  return ses
}

export function getBrowsingSession(partition: string): Session {
  const ses = session.fromPartition(partition)
  partitions.set(ses, partition)
  return configureBrowsingSession(ses, isIncognitoPartition(partition))
}

/** Inkognito-Session beim Schließen des Fensters restlos leeren. */
export async function destroyIncognitoSession(partition: string): Promise<void> {
  if (!isIncognitoPartition(partition)) return
  const ses = session.fromPartition(partition)
  await ses.clearStorageData().catch(() => undefined)
  await ses.clearCache().catch(() => undefined)
  await ses.clearAuthCache().catch(() => undefined)
}

/** Konfiguriert alle bekannten Profil-Sessions beim Start. */
export function initSessions(): void {
  for (const profile of settingsStore.get().profiles) getBrowsingSession(partitionForProfile(profile))
  // Auch die Default-Session (UI, Updater, Filterlisten-Downloads) bekommt den Chrome-UA
  applyChromeIdentity(session.defaultSession)
}
