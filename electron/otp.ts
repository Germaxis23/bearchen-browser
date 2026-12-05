import { ipcMain, net, webContents, type BrowserWindow, type Session, type WebContents, type WebFrameMain } from 'electron'
import { IPC, WEB_IPC, type PagePrompt } from '@shared/types'
import { settingsStore } from './settings'
import { sendToFrame, webFrameInfo } from './webFrames'

/**
 * Einmalcodes aus Gmail.
 * Sobald eine Seite ein Code-Feld zeigt (z. B. Disney+ „Einmalpasscode“), schaut der Browser
 * bis zu 3 Minuten lang alle paar Sekunden in den Gmail-Feed der ungelesenen Mails –
 * mit deiner bestehenden Gmail-Anmeldung in diesem Profil, direkt bei Google, ohne fremde Dienste.
 * Findet er einen Code, zeigt er ihn mit Absender an; eingefügt wird erst nach deinem Klick.
 */

const FEED_URL = 'https://mail.google.com/mail/u/0/feed/atom'
const POLL_MS = 4000
const WATCH_MS = 3 * 60_000
/** Mails, die kurz vor dem Erscheinen des Feldes ankamen, zählen mit (Code wurde auf der Vorseite angefordert). */
const LOOKBACK_MS = 3 * 60_000

interface Watch {
  frame: WebFrameMain
  site: string
  ses: Session
  since: number
  until: number
  timer: NodeJS.Timeout | null
  offered: Set<string>
  code: string | null
}

interface MailEntry {
  title: string
  summary: string
  issued: number
  name: string
  email: string
}

function decode(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

export function parseFeed(xml: string): MailEntry[] {
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map((m) => {
    const get = (tag: string): string => decode(m[1].match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`))?.[1] ?? '').trim()
    return { title: get('title'), summary: get('summary'), issued: Date.parse(get('issued')) || 0, name: get('name'), email: get('email') }
  })
}

const KEYWORDS = /(code|passcode|pin\b|otp|einmal|bestätigung|verifizierung|verification|verify|sicherheits|security|one.?time|anmelde|login|kennwort)/i

/** Code aus Betreff + Vorschau einer Mail ziehen (4–8 Ziffern, auch „123 456“). */
export function extractCode(text: string): string | null {
  if (!KEYWORDS.test(text)) return null
  const candidates: string[] = []
  // Punkt/Komma nur *innerhalb* von Zahlen ausschließen (Preise, Dezimalzahlen) – am Satzende ist ok
  for (const m of text.matchAll(/(?<![\d:/€$#-]|\d[.,])(\d{3})[ -](\d{3})(?![\d:/-]|[.,]\d)/g)) candidates.push(m[1] + m[2])
  for (const m of text.matchAll(/(?<![\d:/€$#-]|\d[.,])(\d{4,8})(?![\d:/-]|[.,]\d|\s?(?:€|EUR|%|Uhr|h\b))/g)) {
    if (m[1].length === 4 && /^(19|20)\d\d$/.test(m[1])) continue // Jahreszahl
    candidates.push(m[1])
  }
  return candidates.find((c) => c.length === 6) ?? candidates[0] ?? null
}

function senderMatches(site: string, mail: MailEntry): boolean {
  const name = site.split('.')[0].toLowerCase()
  const domain = mail.email.toLowerCase().split('@')[1] ?? ''
  const label = domain.split('.').slice(-2, -1)[0] ?? ''
  return domain.includes(name) || (label.length >= 4 && name.includes(label)) || mail.name.toLowerCase().replace(/\s/g, '').includes(name)
}

function fetchFeed(ses: Session): Promise<string | null> {
  return new Promise((resolve) => {
    const req = net.request({ url: FEED_URL, session: ses, useSessionCookies: true, redirect: 'manual' })
    const timeout = setTimeout(() => {
      req.abort()
      resolve(null)
    }, 10_000)
    const done = (v: string | null): void => {
      clearTimeout(timeout)
      resolve(v)
    }
    req.on('redirect', () => {
      req.abort() // Weiterleitung zum Login = nicht bei Gmail angemeldet
      done(null)
    })
    req.on('response', (res) => {
      if (res.statusCode !== 200) {
        done(null)
        return
      }
      let body = ''
      res.on('data', (c) => (body += c.toString('utf8')))
      res.on('end', () => done(body))
      res.on('error', () => done(null))
    })
    req.on('error', () => done(null))
    req.end()
  })
}

interface Deps {
  handle: <T extends unknown[], R>(channel: string, fn: (win: BrowserWindow, ...args: T) => R | Promise<R>) => void
  sendToHost: (contents: WebContents, channel: string, ...args: unknown[]) => void
}

export function initOtp({ handle, sendToHost }: Deps): void {
  const watches = new Map<number, Watch>()

  const stop = (id: number): void => {
    const w = watches.get(id)
    if (w?.timer) clearTimeout(w.timer)
    if (w) w.timer = null
  }

  const poll = async (id: number): Promise<void> => {
    const w = watches.get(id)
    const wc = webContents.fromId(id)
    if (!w || !wc || wc.isDestroyed()) return
    w.timer = null
    const xml = await fetchFeed(w.ses)
    if (xml === null) return // nicht angemeldet oder offline → aufhören, nichts anzeigen
    const hits = parseFeed(xml)
      .filter((m) => m.issued >= w.since)
      .map((m) => ({ mail: m, code: extractCode(`${m.title}\n${m.summary}`), match: senderMatches(w.site, m) }))
      .filter((h): h is { mail: MailEntry; code: string; match: boolean } => !!h.code && !w.offered.has(h.code))
      .sort((a, b) => Number(b.match) - Number(a.match) || b.mail.issued - a.mail.issued)
    const best = hits[0]
    if (best) {
      w.offered.add(best.code)
      w.code = best.code
      const prompt: PagePrompt = {
        kind: 'otp',
        webContentsId: id,
        site: w.site,
        code: best.code,
        from: best.mail.name || best.mail.email,
        subject: best.mail.title,
        senderMatches: best.match
      }
      sendToHost(wc, IPC.promptShow, prompt)
      return
    }
    if (Date.now() < w.until) w.timer = setTimeout(() => void poll(id), POLL_MS)
  }

  ipcMain.on(WEB_IPC.otpField, (e) => {
    const info = webFrameInfo(e)
    if (!info || info.incognito || !settingsStore.get().otpFromGmail) return
    const id = e.sender.id
    const now = Date.now()
    const prev = watches.get(id)
    stop(id)
    watches.set(id, {
      frame: info.frame,
      site: info.site,
      ses: e.sender.session,
      since: now - LOOKBACK_MS,
      until: now + WATCH_MS,
      timer: null,
      offered: prev?.site === info.site ? prev.offered : new Set(),
      code: null
    })
    if (!prev) e.sender.once('destroyed', () => {
      stop(id)
      watches.delete(id)
    })
    void poll(id)
  })

  handle(IPC.otpFill, (_w, id: number) => {
    const w = watches.get(id)
    if (w?.code) sendToFrame(w.frame, WEB_IPC.otpFill, w.code)
    const wc = webContents.fromId(id)
    if (wc) sendToHost(wc, IPC.promptClear, { webContentsId: id, kind: 'otp' })
  })
  handle(IPC.otpDismiss, (_w, id: number) => {
    const wc = webContents.fromId(id)
    if (wc) sendToHost(wc, IPC.promptClear, { webContentsId: id, kind: 'otp' })
  })
}
