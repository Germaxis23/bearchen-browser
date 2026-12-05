/// <reference lib="dom" />
import { contextBridge, ipcRenderer } from 'electron'
import type { DevicePrefs, MediaFx, WEB_IPC as SharedWebIpc } from '@shared/types'
import { installMediaHelper } from '@shared/mediaHelper'

// Kanalnamen hier direkt, nicht importiert: Sandbox-Preloads können keine weiteren Dateien
// (gemeinsame Build-Chunks) nachladen. `satisfies` stellt sicher, dass sie zu shared/types passen.
const WEB_IPC = {
  pwUsername: 'webpw:username',
  pwSubmit: 'webpw:submit',
  pwFillRequest: 'webpw:fill-request',
  pwFill: 'webpw:fill',
  otpField: 'webotp:field',
  otpFill: 'webotp:fill',
  mediaInit: 'webmedia:init',
  visionWant: 'vision:want',
  visionPort: 'vision:port'
} as const satisfies typeof SharedWebIpc

/**
 * Preload für Webseiten (läuft isoliert von den Skripten der Seite, gibt der Seite nichts frei).
 * - erkennt abgeschickte Logins → Main fragt, ob gespeichert werden soll
 * - füllt gespeicherte Logins aus
 * - erkennt Einmalcode-Felder → Main sucht den Code in Gmail
 */

type Input = HTMLInputElement

function visible(el: Element): boolean {
  const r = el.getBoundingClientRect()
  if (r.width < 2 || r.height < 2) return false
  const cs = getComputedStyle(el)
  return cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0.05
}

const inputs = (): Input[] => [...document.querySelectorAll('input')].filter((i) => !i.disabled && visible(i))
const passwordFields = (): Input[] => inputs().filter((i) => i.type === 'password')
const textLike = (i: Input): boolean => ['text', 'email', 'tel', ''].includes(i.type)
const describe = (i: Input): string =>
  [i.name, i.id, i.placeholder, i.autocomplete, i.getAttribute('aria-label'), i.labels?.[0]?.textContent].filter(Boolean).join(' ')

const OTP_HINT = /(otp|one.?time|passcode|\bpin\b|code|verif|token|2fa|mfa|einmal|bestätig|sicherheits)/i
const NOT_OTP = /(postal|zip|plz|promo|gutschein|coupon|voucher|captcha|search|suche|phone|telefon|iban|card|karte)/i
const USER_HINT = /(user|mail|login|konto|account|benutzer|identifier)/i

function isOtp(i: Input): boolean {
  return i.autocomplete === 'one-time-code' || (OTP_HINT.test(describe(i)) && !NOT_OTP.test(describe(i)))
}

/** Benutzername-/E-Mail-Feld zu einem Passwortfeld (das letzte Textfeld davor). */
function usernameFieldFor(pw: Input | null): Input | null {
  const scope = pw?.form ?? document
  const candidates = [...scope.querySelectorAll('input')].filter((i) => !i.disabled && visible(i) && textLike(i) && !isOtp(i))
  if (pw) {
    const before = candidates.filter((i) => i.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING)
    if (before.length) return before[before.length - 1]
  }
  return candidates.find((i) => i.type === 'email' || /username|email/.test(i.autocomplete) || USER_HINT.test(describe(i))) ?? null
}

function setValue(el: Input, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  el.focus()
  if (setter) setter.call(el, value)
  else el.value = value
  el.dispatchEvent(new Event('input', { bubbles: true }))
  el.dispatchEvent(new Event('change', { bubbles: true }))
}

// ------------------------------------------------------------------ Login erkennen
let lastSent = ''

function capture(): void {
  const pws = passwordFields().filter((p) => p.value)
  if (!pws.length) {
    // mehrstufige Logins (erst E-Mail, dann Passwort): Benutzernamen merken
    const u = usernameFieldFor(null)
    if (u?.value.trim()) ipcRenderer.send(WEB_IPC.pwUsername, u.value.trim())
    return
  }
  // Registrierung/Passwortänderung: das neue Passwort nehmen
  const pw = pws.find((p) => p.autocomplete === 'new-password') ?? pws[0]
  const username = usernameFieldFor(pw)?.value.trim() ?? ''
  const key = `${username}\u0000${pw.value}`
  if (key === lastSent) return
  lastSent = key
  ipcRenderer.send(WEB_IPC.pwSubmit, { username, password: pw.value })
}

document.addEventListener('submit', capture, true)
document.addEventListener(
  'keydown',
  (e) => {
    if (e.key === 'Enter' && e.target instanceof HTMLInputElement) capture()
  },
  true
)
document.addEventListener(
  'click',
  (e) => {
    const target = e.target instanceof Element ? e.target.closest('button, input[type=submit], input[type=button], [role=button]') : null
    if (target) capture()
  },
  true
)

// ------------------------------------------------------------------ Ausfüllen
let fillAsked = false

function fillLogin(cred: { username: string; password: string }, force: boolean): void {
  const pw = passwordFields()[0] ?? null
  const user = usernameFieldFor(pw)
  if (user && cred.username && (force || !user.value)) setValue(user, cred.username)
  if (pw && (force || !pw.value)) setValue(pw, cred.password)
}

async function maybeFill(): Promise<void> {
  if (fillAsked) return
  const hasPw = passwordFields().length > 0
  const hasUser = inputs().some((i) => /username|email/.test(i.autocomplete) || i.type === 'email')
  if (!hasPw && !hasUser) return
  fillAsked = true
  const cred = (await ipcRenderer.invoke(WEB_IPC.pwFillRequest)) as { username: string; password: string } | null
  if (cred) fillLogin(cred, false)
}

ipcRenderer.on(WEB_IPC.pwFill, (_e, cred: { username: string; password: string }) => fillLogin(cred, true))

// ------------------------------------------------------------------ Einmalcodes
let otpTargets: Input[] = []

function findOtpFields(): Input[] {
  const all = inputs().filter((i) => !i.readOnly && (textLike(i) || i.type === 'number'))
  const direct = all.filter((i) => i.autocomplete === 'one-time-code')
  if (direct.length) return direct
  const digits = all.filter((i) => i.maxLength === 1)
  if (digits.length >= 4 && digits.length <= 8) return digits
  return all.filter(isOtp).slice(0, 1)
}

function checkOtp(): void {
  const fields = findOtpFields()
  if (!fields.length || fields[0] === otpTargets[0]) return
  otpTargets = fields
  ipcRenderer.send(WEB_IPC.otpField)
}

ipcRenderer.on(WEB_IPC.otpFill, (_e, code: string) => {
  const fields = otpTargets.filter((f) => f.isConnected)
  if (!fields.length || !/^\d{4,8}$/.test(code)) return
  if (fields.length > 1) fields.forEach((f, i) => code[i] !== undefined && setValue(f, code[i]))
  else setValue(fields[0], code)
})

// ------------------------------------------------------------------ Beobachten
let scheduled = false
let lastHref = location.href
function scan(): void {
  if (location.href !== lastHref) {
    // Single-Page-Apps: neue „Seite“ ohne Neuladen → wieder ausfüllen dürfen
    lastHref = location.href
    fillAsked = false
  }
  if (scheduled) return
  scheduled = true
  setTimeout(() => {
    scheduled = false
    void maybeFill()
    checkOtp()
  }, 400)
}

window.addEventListener('DOMContentLoaded', () => {
  scan()
  new MutationObserver(scan).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['type', 'style', 'class', 'hidden'] })
})

// ------------------------------------------------------------------ Medien (Geräte, Klang, Bild, Loop)
// Muss vor den Skripten der Seite laufen, damit AudioContext/getUserMedia rechtzeitig angepasst sind.
try {
  const init = ipcRenderer.sendSync(WEB_IPC.mediaInit) as { prefs: DevicePrefs; fx: MediaFx } | null
  if (init) {
    contextBridge.executeInMainWorld({ func: installMediaHelper, args: [init] })
    bridgeVision()
  }
} catch {
  /* Seite ohne Hauptwelt-Zugriff (z. B. PDF-Ansicht) */
}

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
