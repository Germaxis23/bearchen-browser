import { useMemo, useState, type ReactNode } from 'react'
import { Check, ClipboardCopy, Copy, Eye, Palette, RotateCcw, Save, Sparkles, Trash2, TriangleAlert, Bot } from 'lucide-react'
import {
  aiUrlWithPrompt,
  applyTheme,
  buildThemePrompt,
  DEFAULT_THEME,
  exportTheme,
  getActiveThemeId,
  loadThemes,
  parseTheme,
  saveThemes,
  setActiveThemeId,
  type Theme,
  type ThemeColors
} from '@/features/themes'

interface Props {
  onOpenUrl: (url: string) => void
}

const box = 'rounded-2xl bg-surface-1 p-5 ring-1 ring-line'
const inputCls =
  'w-full rounded-lg bg-surface-0 px-3 py-2 text-sm text-fg ring-1 ring-line placeholder:text-fg-subtle focus:outline-none focus:ring-2 focus:ring-accent'

function Btn({ children, onClick, primary, disabled, title }: { children: ReactNode; onClick: () => void; primary?: boolean; disabled?: boolean; title?: string }) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      disabled={disabled}
      className={`flex h-9 items-center gap-2 rounded-lg px-3.5 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40 ${
        primary ? 'bg-accent text-surface-0 hover:bg-accent-strong' : 'bg-surface-3 text-fg hover:bg-surface-4'
      }`}
    >
      {children}
    </button>
  )
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <div className="flex gap-4">
      <div className="grid size-7 shrink-0 place-items-center rounded-full bg-accent text-sm font-bold text-surface-0">{n}</div>
      <div className="min-w-0 flex-1 space-y-3">
        <h3 className="pt-0.5 text-sm font-semibold">{title}</h3>
        {children}
      </div>
    </div>
  )
}

/** Mini-Mockup des Browsers – zeigt ein Theme, ohne es anzuwenden (feste Inline-Farben). */
export function ThemePreview({ colors, className = '' }: { colors: ThemeColors; className?: string }) {
  const c = colors
  return (
    <div className={`overflow-hidden rounded-lg ring-1 ${className}`} style={{ background: c['surface-0'], borderColor: c.line }} aria-hidden>
      <div className="flex items-end gap-1 px-1.5 pt-1.5">
        <div className="mb-1 size-2.5 rounded-sm" style={{ background: c.accent }} />
        <div className="h-3.5 w-14 rounded-t" style={{ background: c['surface-2'] }} />
        <div className="h-3.5 w-10 rounded-t" style={{ background: c['surface-1'] }} />
      </div>
      <div className="flex items-center gap-1 px-1.5 py-1" style={{ background: c['surface-2'], borderBottom: `1px solid ${c.line}` }}>
        <div className="size-1.5 rounded-full" style={{ background: c['fg-muted'] }} />
        <div className="size-1.5 rounded-full" style={{ background: c['fg-muted'] }} />
        <div className="h-2.5 flex-1 rounded-full" style={{ background: c['surface-1'] }} />
        <div className="h-2 w-3 rounded-sm" style={{ background: c.accent }} />
      </div>
      <div className="flex gap-1.5 p-1.5">
        <div className="w-1/4 space-y-1 rounded p-1" style={{ background: c['surface-1'] }}>
          <div className="h-1 w-3/4 rounded" style={{ background: c.fg }} />
          <div className="h-1 w-1/2 rounded" style={{ background: c['fg-subtle'] }} />
          <div className="h-1 w-2/3 rounded" style={{ background: c['fg-subtle'] }} />
        </div>
        <div className="flex-1 space-y-1 rounded p-1.5" style={{ background: c['surface-1'], boxShadow: `inset 0 0 0 1px ${c.line}` }}>
          <div className="flex items-center justify-between">
            <div className="h-1.5 w-1/3 rounded" style={{ background: c.fg }} />
            <div className="h-2 w-3.5 rounded-full" style={{ background: c.accent }} />
          </div>
          <div className="h-1 w-5/6 rounded" style={{ background: c['fg-muted'] }} />
          <div className="h-1 w-2/3 rounded" style={{ background: c['fg-muted'] }} />
          <div className="flex gap-1 pt-0.5">
            <div className="h-2 w-6 rounded" style={{ background: c.accent }} />
            <div className="h-2 w-6 rounded" style={{ background: c['surface-3'] }} />
            <div className="ml-auto size-2 rounded-full" style={{ background: c.ok }} />
            <div className="size-2 rounded-full" style={{ background: c.danger }} />
          </div>
        </div>
      </div>
    </div>
  )
}

export function ThemesSection({ onOpenUrl }: Props) {
  const [themes, setThemes] = useState<Theme[]>(loadThemes)
  const [activeId, setActiveId] = useState(getActiveThemeId)
  const active = themes.find((t) => t.id === activeId) ?? DEFAULT_THEME

  // Schritt 1 – Prompt
  const [wish, setWish] = useState('')
  const [mode, setMode] = useState<'dark' | 'light' | 'egal'>('egal')
  const [withPreview, setWithPreview] = useState(true)
  const [copied, setCopied] = useState<string | null>(null)
  const prompt = useMemo(() => buildThemePrompt({ wish, mode, withPreview, base: active }), [wish, mode, withPreview, active])

  // Schritt 3 – Code einspielen
  const [code, setCode] = useState('')
  const [testing, setTesting] = useState(false)
  const parsed = useMemo(() => (code.trim() ? parseTheme(code) : null), [code])

  const copy = async (what: string): Promise<void> => {
    await navigator.clipboard.writeText(what === 'prompt' ? prompt : what)
    setCopied(what === 'prompt' ? 'prompt' : 'code')
    setTimeout(() => setCopied(null), 1800)
  }

  const activate = (theme: Theme): void => {
    applyTheme(theme)
    setActiveThemeId(theme.id)
    setActiveId(theme.id)
    setTesting(false)
  }

  const stopTesting = (): void => {
    applyTheme(active)
    setTesting(false)
  }

  const saveParsed = (): void => {
    if (!parsed?.theme) return
    const next = [...themes, parsed.theme]
    saveThemes(next)
    setThemes(next)
    activate(parsed.theme)
    setCode('')
  }

  const remove = (id: string): void => {
    const next = themes.filter((t) => t.id !== id)
    saveThemes(next)
    setThemes(next)
    if (id === activeId) activate(DEFAULT_THEME)
  }

  return (
    <>
      <section className={box}>
        <div className="mb-1 flex items-center gap-2">
          <Sparkles className="size-5 text-accent" />
          <h2 className="text-base font-semibold">Theme mit KI erstellen</h2>
        </div>
        <p className="mb-5 text-sm text-fg-muted">
          Beschreibe deinen Wunsch – der Browser baut daraus einen fertigen Prompt. Die KI erzeugt ein Vorschaubild und den Theme-Code, den du hier
          einfügst. Themes enthalten nur Farben (kein Skript, keine Links) und sind daher sicher.
        </p>

        <div className="space-y-6">
          <Step n={1} title="Wunsch beschreiben">
            <textarea
              className={`${inputCls} min-h-20 resize-y`}
              placeholder="z. B. „Nordisches Winter-Theme, Eisblau mit warmem Holz-Akzent, ruhig und edel“"
              value={wish}
              onChange={(e) => setWish(e.target.value)}
            />
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex rounded-lg bg-surface-0 p-0.5 ring-1 ring-line" role="radiogroup" aria-label="Hell oder dunkel">
                {(
                  [
                    ['egal', 'KI entscheidet'],
                    ['dark', 'Dunkel'],
                    ['light', 'Hell']
                  ] as const
                ).map(([m, label]) => (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={mode === m}
                    onClick={() => setMode(m)}
                    className={`h-8 rounded-md px-3 text-sm ${mode === m ? 'bg-surface-3 font-semibold text-fg' : 'text-fg-muted hover:text-fg'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <label className="flex h-9 cursor-pointer items-center gap-2 rounded-lg px-2 text-sm text-fg-muted hover:text-fg">
                <input type="checkbox" checked={withPreview} onChange={(e) => setWithPreview(e.target.checked)} className="size-4 accent-[var(--color-accent)]" />
                Vorschaubild anfordern
              </label>
            </div>
          </Step>

          <Step n={2} title="Prompt an eine KI geben">
            <div className="flex flex-wrap gap-2">
              <Btn primary onClick={() => void copy('prompt')}>
                {copied === 'prompt' ? <Check className="size-4" /> : <ClipboardCopy className="size-4" />}
                {copied === 'prompt' ? 'Kopiert!' : 'Prompt kopieren'}
              </Btn>
              <Btn
                title="Öffnet claude.ai mit vorausgefülltem Prompt"
                onClick={() => {
                  void copy('prompt')
                  onOpenUrl(aiUrlWithPrompt('claude', prompt))
                }}
              >
                <Sparkles className="size-4 text-[#d97757]" />
                In Claude öffnen
              </Btn>
              <Btn
                title="Öffnet Gemini – Prompt liegt in der Zwischenablage (Strg+V)"
                onClick={() => {
                  void copy('prompt')
                  onOpenUrl(aiUrlWithPrompt('gemini', prompt))
                }}
              >
                <Bot className="size-4 text-[#7aa2ff]" />
                In Gemini öffnen
              </Btn>
            </div>
            <p className="text-xs text-fg-subtle">
              Bei Gemini liegt der Prompt in der Zwischenablage – einfach mit Strg+V einfügen. Vorschaubilder erzeugen Claude bzw. Gemini direkt im Chat.
            </p>
            <details className="rounded-lg bg-surface-0 ring-1 ring-line">
              <summary className="cursor-pointer px-3 py-2 text-sm text-fg-muted hover:text-fg">Prompt ansehen</summary>
              <pre className="max-h-72 overflow-auto whitespace-pre-wrap px-3 pb-3 text-xs text-fg-muted select-text">{prompt}</pre>
            </details>
          </Step>

          <Step n={3} title="Code der KI hier einfügen">
            <textarea
              className={`${inputCls} min-h-36 resize-y font-mono text-xs`}
              placeholder="Antwort oder ```json-Codeblock der KI hier einfügen …"
              spellCheck={false}
              value={code}
              onChange={(e) => {
                setCode(e.target.value)
                if (testing) stopTesting()
              }}
            />
            {parsed && (
              <div className="space-y-3">
                {parsed.errors.length > 0 && (
                  <ul className="space-y-1 rounded-lg bg-danger/10 p-3 text-sm text-danger ring-1 ring-danger/30" role="alert">
                    {parsed.errors.map((e) => (
                      <li key={e}>{e}</li>
                    ))}
                  </ul>
                )}
                {parsed.theme && (
                  <div className="flex flex-col gap-4 md:flex-row">
                    <ThemePreview colors={parsed.theme.colors} className="w-full shrink-0 md:w-64" />
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="font-semibold">{parsed.theme.name}</div>
                      {parsed.theme.description && <p className="text-sm text-fg-muted">{parsed.theme.description}</p>}
                      {parsed.warnings.length > 0 && (
                        <ul className="space-y-1 text-xs text-fg-muted">
                          {parsed.warnings.map((w) => (
                            <li key={w} className="flex gap-1.5">
                              <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-accent" />
                              {w}
                            </li>
                          ))}
                        </ul>
                      )}
                      <div className="flex flex-wrap gap-2 pt-1">
                        {testing ? (
                          <Btn onClick={stopTesting}>
                            <RotateCcw className="size-4" />
                            Test beenden
                          </Btn>
                        ) : (
                          <Btn
                            onClick={() => {
                              applyTheme(parsed.theme!)
                              setTesting(true)
                            }}
                          >
                            <Eye className="size-4" />
                            Live testen
                          </Btn>
                        )}
                        <Btn primary onClick={saveParsed}>
                          <Save className="size-4" />
                          Speichern & aktivieren
                        </Btn>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </Step>
        </div>
      </section>

      <section className={box}>
        <div className="mb-4 flex items-center gap-2">
          <Palette className="size-5 text-accent" />
          <h2 className="text-base font-semibold">Meine Themes</h2>
        </div>
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {themes.map((t) => (
            <li key={t.id} className={`rounded-xl bg-surface-0 p-3 ring-1 ${t.id === activeId ? 'ring-2 ring-accent' : 'ring-line'}`}>
              <ThemePreview colors={t.colors} />
              <div className="mt-2 flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold">{t.name}</div>
                  <div className="text-xs text-fg-subtle">{t.mode === 'dark' ? 'Dunkel' : 'Hell'}</div>
                </div>
                <button
                  type="button"
                  onClick={() => void copy(exportTheme(t))}
                  className="grid size-8 place-items-center rounded-lg text-fg-muted hover:bg-surface-3 hover:text-fg"
                  title="Theme-Code kopieren (zum Teilen oder Weiterbearbeiten)"
                  aria-label={`${t.name}: Code kopieren`}
                >
                  <Copy className="size-4" />
                </button>
                {t.id !== DEFAULT_THEME.id && (
                  <button
                    type="button"
                    onClick={() => remove(t.id)}
                    className="grid size-8 place-items-center rounded-lg text-danger hover:bg-danger/15"
                    aria-label={`${t.name} löschen`}
                    title="Löschen"
                  >
                    <Trash2 className="size-4" />
                  </button>
                )}
                {t.id === activeId ? (
                  <span className="px-2 text-xs font-semibold text-accent">aktiv</span>
                ) : (
                  <Btn onClick={() => activate(t)}>Aktivieren</Btn>
                )}
              </div>
            </li>
          ))}
        </ul>
        {copied === 'code' && <p className="mt-3 text-xs text-ok">Theme-Code kopiert.</p>}
      </section>
    </>
  )
}
