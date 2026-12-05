import type { Session, WebContents } from 'electron'

/**
 * Browser-Identität.
 *
 * Normal: Chrome-User-Agent aus der tatsächlich gebündelten Chromium-Version (ohne
 * "Electron" und App-Namen). Die Client-Hints (Sec-CH-UA) bleiben unverändert, damit
 * Header und navigator.userAgentData zusammenpassen – ein Widerspruch löst bei Google
 * "Ungewöhnlicher Datenverkehr"/reCAPTCHA aus.
 *
 * Google-Anmeldung: accounts.google.com prüft Chrome-spezifische Merkmale und sperrt
 * eingebettete Chromium-Browser ("Dieser Browser oder diese App ist unter Umständen nicht
 * sicher"). Nur auf den Anmeldeseiten meldet sich der Browser deshalb als Firefox und
 * sendet keine Chrome-Client-Hints. Nach dem Login (Gmail, YouTube, Drive …) gilt wieder
 * die Chrome-Identität; die Anmelde-Cookies bleiben gültig.
 */
const CHROME_MAJOR = process.versions.chrome.split('.')[0]

export const CHROME_USER_AGENT =
  `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ` +
  `(KHTML, like Gecko) Chrome/${CHROME_MAJOR}.0.0.0 Safari/537.36`

/** Aktuelle Firefox-Hauptversion schätzen (Release alle 4 Wochen, v128 am 09.07.2024). */
function firefoxMajor(): number {
  const base = Date.UTC(2024, 6, 9)
  const weeks4 = 28 * 24 * 60 * 60 * 1000
  return 128 + Math.max(0, Math.floor((Date.now() - base) / weeks4) - 1)
}

export const FIREFOX_USER_AGENT = (() => {
  const v = firefoxMajor()
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:${v}.0) Gecko/20100101 Firefox/${v}.0`
})()

const LOGIN_HOST_RE = /^accounts\.(google\.[a-z.]+|youtube\.com)$/i

export function isGoogleLoginUrl(url: string): boolean {
  try {
    return LOGIN_HOST_RE.test(new URL(url).hostname)
  } catch {
    return false
  }
}

export function userAgentFor(url: string): string {
  return isGoogleLoginUrl(url) ? FIREFOX_USER_AGENT : CHROME_USER_AGENT
}

/** Entfernt "Electron/x.y.z" und den App-Namen aus einem beliebigen UA-String. */
export function sanitizeUserAgent(ua: string, appName: string): string {
  const escaped = appName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '[\\s-]?')
  return ua
    .replace(/\sElectron\/[\d.]+/gi, '')
    .replace(new RegExp(`\\s${escaped}\\/[\\w.\\-]+`, 'gi'), '')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

const configured = new WeakSet<Session>()

/**
 * Setzt den Chrome-UA für eine Session. onBeforeSendHeaders erlaubt nur einen Listener
 * pro Session – dieses Modul ist der einzige Besitzer dieses Hooks.
 */
export function applyChromeIdentity(ses: Session): void {
  if (configured.has(ses)) return
  configured.add(ses)
  ses.setUserAgent(CHROME_USER_AGENT, 'de-DE,de;q=0.9,en-US;q=0.8,en;q=0.7')

  ses.webRequest.onBeforeSendHeaders((details, callback) => {
    const headers = details.requestHeaders
    const uaKey = Object.keys(headers).find((k) => k.toLowerCase() === 'user-agent')
    // Anmeldeseite selbst (auch die allererste Anfrage, bevor die Seite umgestellt ist)
    if (isGoogleLoginUrl(details.url) && uaKey) headers[uaKey] = FIREFOX_USER_AGENT
    // Firefox sendet keine Chrome-Client-Hints → entfernen, damit nichts widerspricht
    if (uaKey && headers[uaKey].includes('Firefox/')) {
      for (const k of Object.keys(headers)) if (/^sec-ch-ua/i.test(k)) delete headers[k]
    }
    callback({ requestHeaders: headers })
  })
}

/** Stellt die Identität eines Tabs bei jeder Hauptnavigation passend zur Ziel-URL ein. */
export function attachLoginIdentity(contents: WebContents): void {
  const update = (url: string): void => {
    const ua = userAgentFor(url)
    if (contents.getUserAgent() !== ua) contents.setUserAgent(ua)
  }
  contents.on('did-start-navigation', (d) => {
    if (d.isMainFrame && !d.isSameDocument) update(d.url)
  })
  contents.on('will-redirect', (d) => {
    if (d.isMainFrame) update(d.url)
  })
}
