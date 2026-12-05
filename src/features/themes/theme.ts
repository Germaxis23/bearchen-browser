/**
 * KI-Themes: Format, Validierung, Anwendung und Speicherung.
 *
 * Ein Theme ist reines JSON mit Farb-Tokens – kein CSS, kein JavaScript, keine URLs.
 * Dadurch kann KI-generierter Code gefahrlos eingespielt werden: Er kann nur Farben
 * ändern, nie Skripte ausführen oder externe Ressourcen nachladen.
 * Gespeichert wird in localStorage (UI-Einstellung, keine Cookies).
 */

export const THEME_FORMAT = 'baerchen-theme'

export const THEME_TOKENS = {
  'surface-0': 'Tiefster Hintergrund: Tab-Leiste, Fensterrahmen, leere Flächen',
  'surface-1': 'Adressfeld, Karten in den Einstellungen, Seitenleiste',
  'surface-2': 'Aktiver Tab und Navigationsleiste',
  'surface-3': 'Hover-Zustand von Buttons, Sekundär-Buttons',
  'surface-4': 'Stärkerer Hover, ausgeschaltete Schalter, Scrollbalken',
  line: 'Dünne Trennlinien und Rahmen',
  fg: 'Haupttext (muss auf allen surface-Farben gut lesbar sein)',
  'fg-muted': 'Sekundärer Text, Icons',
  'fg-subtle': 'Dezenter Text, Platzhalter',
  accent: 'Akzentfarbe: aktive Schalter, Primär-Buttons, Blocker-Schild, Fokus-Ring',
  'accent-strong': 'Hover-Variante der Akzentfarbe',
  danger: 'Fehler und Löschen',
  ok: 'Erfolg / installiert'
} as const

export type ThemeToken = keyof typeof THEME_TOKENS
export type ThemeColors = Record<ThemeToken, string>

export interface Theme {
  format: typeof THEME_FORMAT
  version: 1
  id: string
  name: string
  author?: string
  description?: string
  mode: 'dark' | 'light'
  colors: ThemeColors
}

export const DEFAULT_THEME: Theme = {
  format: THEME_FORMAT,
  version: 1,
  id: 'baerchen-dark',
  name: 'Bärchen Dunkel',
  author: 'Bärchen Browser',
  description: 'Standard-Theme: dunkles Anthrazit mit Honig-Akzent',
  mode: 'dark',
  colors: {
    'surface-0': '#0b0d11',
    'surface-1': '#12151b',
    'surface-2': '#1a1e26',
    'surface-3': '#242a35',
    'surface-4': '#2f3644',
    line: '#2a303c',
    fg: '#e6e8ec',
    'fg-muted': '#a3acbb',
    'fg-subtle': '#7d8697',
    accent: '#f5a524',
    'accent-strong': '#ffb94a',
    danger: '#f87171',
    ok: '#4ade80'
  }
}

// ---------------------------------------------------------------- Farben & Kontrast

const HEX_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i

function expandHex(hex: string): string {
  const h = hex.slice(1)
  return h.length === 3 ? `#${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}` : `#${h}`
}

function luminance(hex: string): number {
  const h = expandHex(hex).slice(1)
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrastRatio(a: string, b: string): number {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (l1 + 0.05) / (l2 + 0.05)
}

// ---------------------------------------------------------------- Parsen & Prüfen

export interface ParseResult {
  theme?: Theme
  errors: string[]
  warnings: string[]
}

/** Holt das JSON aus einer KI-Antwort (auch mit ```json-Codeblock und Begleittext). */
function extractJson(text: string): string {
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)
  if (fence) return fence[1].trim()
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  return start >= 0 && end > start ? text.slice(start, end + 1) : text.trim()
}

function slug(s: string): string {
  return (
    s
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'theme'
  )
}

const clean = (v: unknown, max: number): string | undefined =>
  typeof v === 'string' ? v.replace(/[<>{}]/g, '').trim().slice(0, max) || undefined : undefined

export function parseTheme(input: string): ParseResult {
  const errors: string[] = []
  const warnings: string[] = []
  let raw: unknown
  try {
    raw = JSON.parse(extractJson(input))
  } catch (e) {
    return { errors: [`Kein gültiges JSON: ${(e as Error).message}`], warnings }
  }
  if (!raw || typeof raw !== 'object') return { errors: ['Das Theme muss ein JSON-Objekt sein.'], warnings }
  const obj = raw as Record<string, unknown>

  if (obj.format !== undefined && obj.format !== THEME_FORMAT) warnings.push(`Unbekanntes Format „${String(obj.format)}“ – wird trotzdem versucht.`)
  const name = clean(obj.name, 60) ?? 'KI-Theme'
  const colorsIn = (obj.colors ?? {}) as Record<string, unknown>
  if (typeof colorsIn !== 'object') return { errors: ['Feld „colors“ fehlt.'], warnings }

  const colors = { ...DEFAULT_THEME.colors }
  for (const token of Object.keys(THEME_TOKENS) as ThemeToken[]) {
    const v = colorsIn[token]
    if (v === undefined) {
      warnings.push(`„${token}“ fehlt – Standardwert wird genutzt.`)
      continue
    }
    if (typeof v !== 'string' || !HEX_RE.test(v.trim())) {
      errors.push(`„${token}“ muss eine Hex-Farbe sein (z. B. #1a2b3c), erhalten: ${JSON.stringify(v)}`)
      continue
    }
    colors[token] = expandHex(v.trim()).toLowerCase()
  }
  for (const k of Object.keys(colorsIn)) {
    if (!(k in THEME_TOKENS)) warnings.push(`Unbekannter Schlüssel „${k}“ wird ignoriert.`)
  }
  if (errors.length) return { errors, warnings }

  // Lesbarkeit prüfen (WCAG AA: 4.5:1 für normalen Text)
  for (const bg of ['surface-0', 'surface-1', 'surface-2'] as const) {
    const r = contrastRatio(colors.fg, colors[bg])
    if (r < 4.5) warnings.push(`Text auf ${bg} hat nur Kontrast ${r.toFixed(1)}:1 (empfohlen ≥ 4.5:1).`)
  }
  const accentR = contrastRatio(colors.accent, colors['surface-2'])
  if (accentR < 3) warnings.push(`Akzentfarbe hebt sich kaum ab (${accentR.toFixed(1)}:1, empfohlen ≥ 3:1).`)

  const mode = obj.mode === 'light' || luminance(colors['surface-0']) > 0.4 ? 'light' : 'dark'
  return {
    theme: {
      format: THEME_FORMAT,
      version: 1,
      id: `${slug(name)}-${Date.now().toString(36)}`,
      name,
      author: clean(obj.author, 60),
      description: clean(obj.description, 200),
      mode,
      colors
    },
    errors,
    warnings
  }
}

// ---------------------------------------------------------------- Anwenden

/** Setzt die Farb-Tokens als CSS-Variablen – Tailwind-Klassen (bg-surface-0 …) folgen sofort. */
export function applyTheme(theme: Theme): void {
  const root = document.documentElement
  for (const [token, value] of Object.entries(theme.colors)) root.style.setProperty(`--color-${token}`, value)
  root.style.colorScheme = theme.mode
  root.classList.toggle('dark', theme.mode === 'dark')
  void window.browser?.window.setTitleBarColors(theme.colors['surface-0'], theme.colors['fg-muted'])
}

// ---------------------------------------------------------------- Speicher (localStorage)

const KEY_THEMES = 'baerchen.themes.v1'
const KEY_ACTIVE = 'baerchen.theme.active'

export function loadThemes(): Theme[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY_THEMES) ?? '[]') as unknown[]
    // gespeicherte Themes beim Laden erneut validieren
    const valid = list.flatMap((t) => parseTheme(JSON.stringify(t)).theme ? [{ ...(t as Theme) }] : [])
    return [DEFAULT_THEME, ...valid.filter((t) => t.id !== DEFAULT_THEME.id)]
  } catch {
    return [DEFAULT_THEME]
  }
}

export function saveThemes(themes: Theme[]): void {
  localStorage.setItem(KEY_THEMES, JSON.stringify(themes.filter((t) => t.id !== DEFAULT_THEME.id)))
}

export function getActiveThemeId(): string {
  return localStorage.getItem(KEY_ACTIVE) ?? DEFAULT_THEME.id
}

export function setActiveThemeId(id: string): void {
  localStorage.setItem(KEY_ACTIVE, id)
}

/** Beim Start aufrufen, bevor React rendert (kein Aufblitzen des Standard-Themes). */
export function applyStoredTheme(): void {
  const id = getActiveThemeId()
  applyTheme(loadThemes().find((t) => t.id === id) ?? DEFAULT_THEME)
}

export function exportTheme(theme: Theme): string {
  const { id: _id, ...rest } = theme
  void _id
  return JSON.stringify(rest, null, 2)
}
