import type { MapsProvider } from '@shared/types'

export const GOOGLE_SERVICES = {
  search: 'https://www.google.com',
  gmail: 'https://mail.google.com',
  youtube: 'https://www.youtube.com',
  drive: 'https://drive.google.com'
} as const

export function googleSearchUrl(query: string): string {
  return `https://www.google.com/search?q=${encodeURIComponent(query)}`
}

export function mapsHomeUrl(provider: MapsProvider): string {
  return provider === 'apple' ? 'https://maps.apple.com' : 'https://www.google.com/maps'
}

export function mapsSearchUrl(query: string, provider: MapsProvider): string {
  const q = encodeURIComponent(query)
  return provider === 'apple'
    ? `https://maps.apple.com/?q=${q}`
    : `https://www.google.com/maps/search/?api=1&query=${q}`
}

const KNOWN_SCHEMES = /^(https?|file|about|view-source|data|blob|chrome-extension):/i
/** Präfixe, die eine Kartensuche auslösen: "karte berlin", "maps: café", "route nach hamburg" */
const MAPS_PREFIX = /^(?:karte|karten|maps?|route|navi|map:)\s*:?\s+(.+)$/i
const HOST_LIKE = /^(?:[a-z0-9-]+\.)+[a-z]{2,63}(?::\d{1,5})?(?:[/?#].*)?$/i
const LOCALHOST = /^(?:localhost|\[[0-9a-f:]+\]|\d{1,3}(?:\.\d{1,3}){3})(?::\d{1,5})?(?:[/?#].*)?$/i

/**
 * Intelligente Adresszeile: erkennt URLs, Hostnamen, localhost/IPs und Kartensuchen;
 * alles andere geht als Suchbegriff an Google.
 */
export function resolveInput(raw: string, maps: MapsProvider): string {
  const input = raw.trim()
  if (!input) return ''
  if (KNOWN_SCHEMES.test(input)) return input

  const mapsMatch = MAPS_PREFIX.exec(input)
  if (mapsMatch) return mapsSearchUrl(mapsMatch[1], maps)

  if (!/\s/.test(input)) {
    if (LOCALHOST.test(input)) return `http://${input}`
    if (HOST_LIKE.test(input)) return `https://${input}`
  }
  return googleSearchUrl(input)
}

/** Anzeige in der Adresszeile: bei Google-Suchen den Suchbegriff zeigen ist bewusst NICHT
 *  umgesetzt – die echte URL bleibt sichtbar (Transparenz). */
export function displayUrl(url: string): string {
  if (!url || url === 'about:blank') return ''
  return url
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return ''
  }
}
