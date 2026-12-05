import { DEFAULT_THEME, THEME_FORMAT, THEME_TOKENS, type Theme } from './theme'

export interface PromptOptions {
  /** Freitext-Wunsch des Nutzers, z. B. "Cyberpunk mit Neon-Pink". */
  wish: string
  mode: 'dark' | 'light' | 'egal'
  /** Soll die KI zuerst ein Vorschaubild erzeugen? */
  withPreview: boolean
  /** Als Ausgangspunkt (z. B. zum Abwandeln des aktuellen Themes). */
  base?: Theme
}

/**
 * Baut einen vollständigen Prompt für Claude, Gemini & Co. Die KI liefert
 * 1) ein Vorschaubild des Browsers im neuen Look und
 * 2) einen JSON-Codeblock, der 1:1 in „Einstellungen → Design“ eingefügt werden kann.
 */
export function buildThemePrompt({ wish, mode, withPreview, base = DEFAULT_THEME }: PromptOptions): string {
  const tokenList = Object.entries(THEME_TOKENS)
    .map(([k, desc]) => `- "${k}": ${desc}`)
    .join('\n')
  const template = JSON.stringify(
    {
      format: THEME_FORMAT,
      version: 1,
      name: 'Name des Themes',
      author: 'KI',
      description: 'Ein Satz zur Stimmung',
      mode: mode === 'egal' ? 'dark' : mode,
      colors: base.colors
    },
    null,
    2
  )

  const previewStep = withPreview
    ? `
## Schritt 1 – Vorschaubild
Erzeuge ein Vorschaubild (Mockup, ca. 16:9) des Browsers im neuen Theme. Aufbau von oben nach unten:
1. Schmale Tab-Leiste (Farbe surface-0) mit 3 Tabs: der aktive Tab ist heller (surface-2), links ein kleines quadratisches Logo in der Akzentfarbe, rechts Fenster-Buttons.
2. Navigationsleiste (surface-2): Zurück/Vor/Neu-laden/Home-Icons, eine abgerundete Adresszeile (surface-1) mit "https://www.google.com", rechts ein Schild-Icon mit einer Zahl in Akzentfarbe, vier kleine Icons (Suche, Mail, Video, Drive), ein Umschalter "Google | Apple", die Buttons "Claude" und "Gemini" und ein Zahnrad.
3. Darunter die Einstellungsseite: linke Seitenleiste (surface-1) mit Menüpunkten, rechts Karten (surface-1, Rahmen in "line") mit Überschriften (fg), Beschreibungstext (fg-muted) und Schaltern in der Akzentfarbe.
Nutze exakt die Farben aus deinem JSON (Schritt 2), damit Bild und Code zusammenpassen. Kein Fließtext im Bild außer den genannten Beschriftungen.
`
    : ''

  return `Du bist UI-Designer und erstellst ein Farb-Theme für meinen Desktop-Browser "Bärchen Browser".

## Mein Wunsch
${wish.trim() || '(Überrasche mich mit einem stimmigen, modernen Theme.)'}
Modus: ${mode === 'egal' ? 'dunkel oder hell – such das Passende aus' : mode === 'dark' ? 'dunkel (Dark Mode)' : 'hell (Light Mode)'}
${previewStep}
## Schritt ${withPreview ? '2' : '1'} – Theme-Code
Gib das Theme als EINEN \`\`\`json-Codeblock aus. Regeln:
- Exakt dieses Format, nur diese Schlüssel. Alle Farben als Hex (#rrggbb). Kein CSS, keine Kommentare, keine URLs.
- "surface-0" bis "surface-4" bilden eine Stufenfolge (im Dark Mode von dunkel nach hell, im Light Mode von hell nach etwas dunkler).
- Lesbarkeit: "fg" muss auf surface-0, surface-1 und surface-2 einen Kontrast von mindestens 4.5:1 haben; "fg-muted" mindestens 4.5:1 auf surface-1; "accent" mindestens 3:1 auf surface-2.
- "accent-strong" ist eine etwas hellere/kräftigere Variante von "accent".

Bedeutung der Farb-Tokens:
${tokenList}

Vorlage (aktuelle Werte – bitte ersetzen):
\`\`\`json
${template}
\`\`\`
${withPreview ? '\nZum Schluss: Fasse in 2–3 Sätzen zusammen, welche Stimmung das Theme hat.' : ''}`
}

/** Öffnet die KI mit vorausgefülltem Prompt, sofern der Dienst das unterstützt. */
export function aiUrlWithPrompt(app: 'claude' | 'gemini', prompt: string): string {
  // claude.ai unterstützt ?q= zum Vorausfüllen; Gemini nicht → Prompt aus der Zwischenablage einfügen
  return app === 'claude' ? `https://claude.ai/new?q=${encodeURIComponent(prompt)}` : 'https://gemini.google.com/app'
}
