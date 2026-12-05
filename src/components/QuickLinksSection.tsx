import { useState } from 'react'
import { ArrowDown, ArrowUp, Mail, Plus, TvMinimalPlay, X } from 'lucide-react'
import type { QuickLink, Settings } from '@shared/types'

/** Einstellungen → Schnellzugriff: Postfächer (Mail-Knopf) und Streaming-Dienste (Medien-Knopf). */

interface Props {
  settings: Settings
  onChange: (patch: Partial<Settings>) => void
}

/** Link-Vorlagen je Mail-Anbieter. Gmail/Outlook öffnen direkt das richtige Konto. */
const MAIL_PROVIDERS: { id: string; name: string; url: (email: string) => string }[] = [
  { id: 'gmail', name: 'Gmail', url: (e) => `https://mail.google.com/mail/u/${encodeURIComponent(e)}/` },
  { id: 'outlook', name: 'Outlook / Hotmail', url: (e) => `https://outlook.live.com/mail/0/?login_hint=${encodeURIComponent(e)}` },
  { id: 'gmx', name: 'GMX', url: () => 'https://www.gmx.net/' },
  { id: 'webde', name: 'WEB.DE', url: () => 'https://web.de/' },
  { id: 'icloud', name: 'iCloud Mail', url: () => 'https://www.icloud.com/mail' },
  { id: 'proton', name: 'Proton Mail', url: () => 'https://mail.proton.me/' },
  { id: 'yahoo', name: 'Yahoo Mail', url: () => 'https://mail.yahoo.com/' },
  { id: 'tonline', name: 'T-Online', url: () => 'https://email.t-online.de/' }
]

const MEDIA_SUGGESTIONS: QuickLink[] = [
  { name: 'YouTube', url: 'https://www.youtube.com' },
  { name: 'Twitch', url: 'https://www.twitch.tv' },
  { name: 'Disney+', url: 'https://www.disneyplus.com' },
  { name: 'Netflix', url: 'https://www.netflix.com' },
  { name: 'Paramount+', url: 'https://www.paramountplus.com' },
  { name: 'Prime Video', url: 'https://www.primevideo.com' },
  { name: 'WOW', url: 'https://www.wowtv.de' },
  { name: 'Joyn', url: 'https://www.joyn.de' },
  { name: 'RTL+', url: 'https://plus.rtl.de' },
  { name: 'Crunchyroll', url: 'https://www.crunchyroll.com' },
  { name: 'Apple TV+', url: 'https://tv.apple.com' },
  { name: 'Spotify', url: 'https://open.spotify.com' },
  { name: 'ARD Mediathek', url: 'https://www.ardmediathek.de' },
  { name: 'ZDF Mediathek', url: 'https://www.zdf.de' }
]

const input = 'h-10 w-full rounded-lg bg-surface-2 px-3 text-sm ring-1 ring-line placeholder:text-fg-subtle focus:outline-none focus:ring-2 focus:ring-accent'
const addBtn = 'flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-accent px-4 text-sm font-bold text-surface-0 hover:bg-accent-strong disabled:opacity-40'

function LinkList({ links, onChange }: { links: QuickLink[]; onChange: (l: QuickLink[]) => void }) {
  const move = (i: number, d: -1 | 1): void => {
    const next = [...links]
    ;[next[i], next[i + d]] = [next[i + d], next[i]]
    onChange(next)
  }
  if (!links.length) return <p className="text-sm text-fg-muted">Noch keine Einträge.</p>
  return (
    <ul className="divide-y divide-line">
      {links.map((l, i) => (
        <li key={l.name + l.url} className="flex items-center gap-2 py-2">
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold">
              {l.name}
              {i === 0 && <span className="ml-2 rounded bg-accent/15 px-1.5 py-0.5 text-[10px] font-bold uppercase text-accent">Klick</span>}
            </div>
            <div className="truncate text-xs text-fg-subtle">{l.url}</div>
          </div>
          <button type="button" disabled={i === 0} onClick={() => move(i, -1)} className="grid size-8 place-items-center rounded-lg text-fg-muted hover:bg-surface-3 disabled:opacity-30" aria-label={`${l.name} nach oben`}>
            <ArrowUp className="size-4" />
          </button>
          <button type="button" disabled={i === links.length - 1} onClick={() => move(i, 1)} className="grid size-8 place-items-center rounded-lg text-fg-muted hover:bg-surface-3 disabled:opacity-30" aria-label={`${l.name} nach unten`}>
            <ArrowDown className="size-4" />
          </button>
          <button type="button" onClick={() => onChange(links.filter((_, j) => j !== i))} className="grid size-8 place-items-center rounded-lg text-fg-muted hover:bg-surface-3 hover:text-danger" aria-label={`${l.name} entfernen`}>
            <X className="size-4" />
          </button>
        </li>
      ))}
    </ul>
  )
}

export function QuickLinksSection({ settings, onChange }: Props) {
  const [provider, setProvider] = useState('gmail')
  const [email, setEmail] = useState('')
  const [mediaName, setMediaName] = useState('')
  const [mediaUrl, setMediaUrl] = useState('')

  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
  const addMail = (): void => {
    const p = MAIL_PROVIDERS.find((x) => x.id === provider)!
    const e = email.trim()
    onChange({ mailLinks: [...settings.mailLinks, { name: e, url: p.url(e) }] })
    setEmail('')
  }
  const addMedia = (l: QuickLink): void => {
    if (settings.mediaLinks.some((m) => m.url.replace(/\/$/, '') === l.url.replace(/\/$/, ''))) return
    onChange({ mediaLinks: [...settings.mediaLinks, l] })
  }

  return (
    <>
      <section className="space-y-4 rounded-2xl bg-surface-1 p-5 ring-1 ring-line">
        <div className="flex items-center gap-2">
          <Mail className="size-5 text-accent" />
          <h2 className="text-base font-semibold">Mail-Postfächer</h2>
        </div>
        <p className="text-sm text-fg-muted">Fährst du über den Mail-Knopf, kannst du zwischen deinen Adressen wählen. Ein Klick öffnet die oberste.</p>
        <LinkList links={settings.mailLinks} onChange={(mailLinks) => onChange({ mailLinks })} />
        <form
          className="flex flex-col gap-2 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault()
            if (validEmail) addMail()
          }}
        >
          <select value={provider} onChange={(e) => setProvider(e.target.value)} className={`${input} sm:w-48`} aria-label="Mail-Anbieter">
            {MAIL_PROVIDERS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" placeholder="deine@adresse.de" aria-label="E-Mail-Adresse" className={input} />
          <button type="submit" disabled={!validEmail} className={addBtn}>
            <Plus className="size-4" /> Hinzufügen
          </button>
        </form>
      </section>

      <section className="space-y-4 rounded-2xl bg-surface-1 p-5 ring-1 ring-line">
        <div className="flex items-center gap-2">
          <TvMinimalPlay className="size-5 text-accent" />
          <h2 className="text-base font-semibold">Medien & Streaming</h2>
        </div>
        <p className="text-sm text-fg-muted">Erscheinen beim Drüberfahren über den Medien-Knopf. Ein Klick öffnet den obersten Dienst.</p>
        <LinkList links={settings.mediaLinks} onChange={(mediaLinks) => onChange({ mediaLinks })} />
        <form
          className="flex flex-col gap-2 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault()
            if (!mediaName.trim() || !mediaUrl.trim()) return
            addMedia({ name: mediaName.trim(), url: /^https?:\/\//i.test(mediaUrl.trim()) ? mediaUrl.trim() : `https://${mediaUrl.trim()}` })
            setMediaName('')
            setMediaUrl('')
          }}
        >
          <input value={mediaName} onChange={(e) => setMediaName(e.target.value)} placeholder="Name, z. B. Netflix" aria-label="Name" className={`${input} sm:w-48`} />
          <input value={mediaUrl} onChange={(e) => setMediaUrl(e.target.value)} placeholder="Link, z. B. netflix.com" aria-label="Link" className={input} />
          <button type="submit" disabled={!mediaName.trim() || !mediaUrl.trim()} className={addBtn}>
            <Plus className="size-4" /> Hinzufügen
          </button>
        </form>
        <div>
          <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-fg-subtle">Vorschläge</div>
          <div className="flex flex-wrap gap-1.5">
            {MEDIA_SUGGESTIONS.filter((s) => !settings.mediaLinks.some((m) => m.url.replace(/\/$/, '') === s.url)).map((s) => (
              <button key={s.url} type="button" onClick={() => addMedia(s)} className="flex h-8 items-center gap-1 rounded-full bg-surface-3 px-3 text-xs font-medium hover:bg-surface-4">
                <Plus className="size-3" /> {s.name}
              </button>
            ))}
          </div>
        </div>
      </section>
    </>
  )
}
