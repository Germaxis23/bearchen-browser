import { useEffect, useMemo, useState } from 'react'
import { Copy, Eye, EyeOff, KeyRound, MailCheck, Search, Trash2, X } from 'lucide-react'
import type { PasswordList, Settings } from '@shared/types'

/** Einstellungen → Passwörter: gespeicherte Logins, „Nie speichern“-Liste, Gmail-Codes. */

interface Props {
  settings: Settings
  onChange: (patch: Partial<Settings>) => void
}

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${checked ? 'bg-accent' : 'bg-surface-4'}`}
    >
      <span className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition-all ${checked ? 'left-[22px]' : 'left-0.5'}`} />
    </button>
  )
}

function Row({ icon, title, text, control }: { icon: React.ReactNode; title: string; text: string; control: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent/15 text-accent">{icon}</div>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold">{title}</div>
        <div className="text-sm text-fg-muted">{text}</div>
      </div>
      {control}
    </div>
  )
}

const iconBtn = 'grid size-9 place-items-center rounded-lg text-fg-muted hover:bg-surface-3 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

export function PasswordsSection({ settings, onChange }: Props) {
  const api = window.browser.passwords
  const [list, setList] = useState<PasswordList | null>(null)
  const [query, setQuery] = useState('')
  const [shown, setShown] = useState<Record<string, string>>({})
  const [copied, setCopied] = useState<string | null>(null)

  useEffect(() => {
    void api.list().then(setList)
  }, [])

  const entries = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (list?.entries ?? []).filter((e) => !q || e.site.includes(q) || e.username.toLowerCase().includes(q))
  }, [list, query])

  const toggleShow = async (id: string): Promise<void> => {
    if (shown[id] !== undefined) {
      const { [id]: _, ...rest } = shown
      setShown(rest)
    } else setShown({ ...shown, [id]: await api.reveal(id) })
  }

  const copy = async (id: string, value?: string): Promise<void> => {
    await navigator.clipboard.writeText(value ?? (await api.reveal(id)))
    setCopied(id)
    setTimeout(() => setCopied((c) => (c === id ? null : c)), 1500)
  }

  return (
    <>
      <section className="space-y-4 rounded-2xl bg-surface-1 p-5 ring-1 ring-line">
        <h2 className="text-base font-semibold">Passwörter & Einmalcodes</h2>
        <Row
          icon={<KeyRound className="size-5" />}
          title="Speichern anbieten"
          text="Nach dem Anmelden fragt der Browser, ob er Benutzername/E-Mail und Passwort merken soll. Gespeichert wird nur mit deiner Zustimmung – verschlüsselt mit deinem Windows-Konto, nur auf diesem PC."
          control={<Switch label="Speichern anbieten" checked={settings.savePasswords} onChange={(v) => onChange({ savePasswords: v })} />}
        />
        <Row
          icon={<MailCheck className="size-5" />}
          title="Einmalcodes aus Gmail"
          text="Zeigt eine Seite ein Code-Feld (z. B. Disney+), sucht der Browser den Code in deinen ungelesenen Gmail-Mails – mit deiner Gmail-Anmeldung in diesem Profil. Eingefügt wird erst nach deinem Klick."
          control={<Switch label="Einmalcodes aus Gmail" checked={settings.otpFromGmail} onChange={(v) => onChange({ otpFromGmail: v })} />}
        />
        {list && !list.available && <p className="rounded-lg bg-danger/10 p-3 text-sm text-danger">Windows bietet gerade keine Verschlüsselung an – deshalb wird nichts gespeichert.</p>}
      </section>

      <section className="rounded-2xl bg-surface-1 p-5 ring-1 ring-line">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold">Gespeicherte Logins ({list?.entries.length ?? 0})</h2>
          <label className="relative block w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-subtle" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Suchen …"
              aria-label="Logins durchsuchen"
              className="h-10 w-full rounded-lg bg-surface-2 pl-9 pr-3 text-sm ring-1 ring-line focus:outline-none focus:ring-2 focus:ring-accent"
            />
          </label>
        </div>
        {entries.length === 0 ? (
          <p className="text-sm text-fg-muted">{list?.entries.length ? 'Nichts gefunden.' : 'Noch keine Logins gespeichert. Melde dich einfach auf einer Seite an – der Browser fragt dann.'}</p>
        ) : (
          <ul className="divide-y divide-line">
            {entries.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
                <div className="min-w-0 flex-1 basis-48">
                  <div className="truncate text-sm font-semibold">{e.site}</div>
                  <button type="button" onClick={() => void copy(`${e.id}-u`, e.username)} className="max-w-full truncate text-left text-sm text-fg-muted hover:text-fg" title="Benutzernamen kopieren">
                    {copied === `${e.id}-u` ? 'Kopiert ✓' : e.username || '(ohne Benutzername)'}
                  </button>
                </div>
                <code className="min-w-28 font-mono text-sm text-fg-muted">{shown[e.id] ?? '••••••••'}</code>
                <div className="flex gap-1">
                  <button type="button" className={iconBtn} onClick={() => void toggleShow(e.id)} aria-label={shown[e.id] !== undefined ? 'Passwort verbergen' : 'Passwort anzeigen'} title={shown[e.id] !== undefined ? 'Verbergen' : 'Anzeigen'}>
                    {shown[e.id] !== undefined ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                  </button>
                  <button type="button" className={iconBtn} onClick={() => void copy(e.id)} aria-label="Passwort kopieren" title={copied === e.id ? 'Kopiert ✓' : 'Passwort kopieren'}>
                    <Copy className={`size-4 ${copied === e.id ? 'text-ok' : ''}`} />
                  </button>
                  <button
                    type="button"
                    className={`${iconBtn} hover:text-danger`}
                    onClick={() => confirm(`Login für ${e.site} (${e.username}) wirklich löschen?`) && void api.remove(e.id).then(setList)}
                    aria-label="Login löschen"
                    title="Löschen"
                  >
                    <Trash2 className="size-4" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {!!list?.never.length && (
        <section className="rounded-2xl bg-surface-1 p-5 ring-1 ring-line">
          <h2 className="mb-3 text-base font-semibold">Nie speichern für</h2>
          <ul className="flex flex-wrap gap-2">
            {list.never.map((site) => (
              <li key={site} className="flex items-center gap-1 rounded-full bg-surface-3 py-1 pl-3 pr-1 text-sm">
                {site}
                <button type="button" onClick={() => void api.removeNever(site).then(setList)} className="grid size-6 place-items-center rounded-full hover:bg-surface-4" aria-label={`${site} wieder erlauben`}>
                  <X className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  )
}
