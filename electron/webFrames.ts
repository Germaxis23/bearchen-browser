import { session, type IpcMainEvent, type IpcMainInvokeEvent, type WebFrameMain } from 'electron'
import { isIncognitoPartition, partitionOf } from './sessions'

/**
 * Prüft Nachrichten aus dem Webseiten-Preload. Die Herkunft (Seite) kommt immer aus
 * dem tatsächlich sendenden Frame – nie aus dem, was die Seite selbst behauptet.
 */
export interface WebFrameInfo {
  frame: WebFrameMain
  host: string
  /** registrierbare Domain, z. B. "disneyplus.com" für "www.disneyplus.com" */
  site: string
  incognito: boolean
}

const TWO_PART_SUFFIX = new Set(['co', 'com', 'org', 'net', 'gov', 'ac', 'edu', 'or', 'ne'])

export function siteOf(host: string): string {
  const parts = host.toLowerCase().replace(/^www\./, '').split('.')
  if (parts.length <= 2 || /^\d+$/.test(parts[parts.length - 1])) return parts.join('.')
  const sld = parts[parts.length - 2]
  if (TWO_PART_SUFFIX.has(sld) && parts[parts.length - 1].length === 2) return parts.slice(-3).join('.')
  return parts.slice(-2).join('.')
}

export function webFrameInfo(e: IpcMainEvent | IpcMainInvokeEvent): WebFrameInfo | null {
  const frame = e.senderFrame
  if (!frame || e.sender.session === session.defaultSession) return null // die Browser-Oberfläche selbst
  let url: URL
  try {
    url = new URL(frame.origin)
  } catch {
    return null
  }
  const local = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)
  if (url.protocol !== 'https:' && !local) return null
  return {
    frame,
    host: url.hostname,
    site: siteOf(url.hostname),
    incognito: isIncognitoPartition(partitionOf(e.sender.session) ?? '')
  }
}

/** Nachricht an einen Frame schicken, falls er noch existiert. */
export function sendToFrame(frame: WebFrameMain | undefined, channel: string, payload: unknown): void {
  try {
    if (frame && !frame.detached) frame.send(channel, payload)
  } catch {
    /* Frame ist inzwischen weg */
  }
}
