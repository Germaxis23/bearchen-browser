import { Camera, KeyRound, MailCheck, Mic, TriangleAlert, X } from 'lucide-react'
import { useState } from 'react'
import type { PagePrompt } from '@shared/types'

/**
 * Hinweis-Karte oben rechts über der Webseite:
 * „Passwort speichern?“, „Welchen Login einfügen?“ oder „Code aus Gmail einfügen?“.
 */

interface Props {
  prompts: PagePrompt[]
  onDismiss: (p: PagePrompt) => void
}

const btn = 'h-9 rounded-lg px-3.5 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'
const primary = `${btn} bg-accent text-surface-0 hover:bg-accent-strong`
const secondary = `${btn} bg-surface-3 text-fg hover:bg-surface-4`
const ghost = `${btn} text-fg-muted hover:bg-surface-3 hover:text-fg`

function Card({ icon, title, children, onClose }: { icon: React.ReactNode; title: string; children: React.ReactNode; onClose: () => void }) {
  return (
    <div role="dialog" aria-label={title} className="anim-rise pointer-events-auto w-full max-w-sm rounded-2xl bg-surface-2/95 p-4 text-fg shadow-2xl ring-1 ring-line backdrop-blur-xl">
      <div className="mb-3 flex items-start gap-3">
        <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent/15 text-accent">{icon}</div>
        <div className="min-w-0 flex-1 pt-1.5 text-sm font-semibold">{title}</div>
        <button type="button" onClick={onClose} className="grid size-8 place-items-center rounded-lg text-fg-subtle hover:bg-surface-3 hover:text-fg" aria-label="Schließen">
          <X className="size-4" />
        </button>
      </div>
      {children}
    </div>
  )
}

export function PromptBar({ prompts, onDismiss }: Props) {
  if (!prompts.length) return null
  const api = window.browser
  return (
    <div className="pointer-events-none absolute right-3 top-3 z-30 flex w-[calc(100%-1.5rem)] max-w-sm flex-col gap-3">
      {prompts.map((p) => {
        const close = (): void => onDismiss(p)
        if (p.kind === 'save') {
          return (
            <Card key="save" icon={<KeyRound className="size-5" />} title={p.update ? `Passwort für ${p.site} aktualisieren?` : `Login für ${p.site} speichern?`} onClose={() => void api.passwords.respond(p.webContentsId, 'dismiss')}>
              <p className="mb-3 truncate text-sm text-fg-muted">
                {p.username || 'ohne Benutzername'} · ••••••••
              </p>
              <p className="mb-3 text-xs text-fg-subtle">Wird verschlüsselt nur auf diesem PC gespeichert.</p>
              <div className="flex flex-wrap justify-end gap-2">
                <button type="button" className={ghost} onClick={() => void api.passwords.respond(p.webContentsId, 'never')}>
                  Nie für diese Seite
                </button>
                <button type="button" className={secondary} onClick={() => void api.passwords.respond(p.webContentsId, 'dismiss')}>
                  Nicht jetzt
                </button>
                <button type="button" className={primary} onClick={() => void api.passwords.respond(p.webContentsId, 'save')}>
                  {p.update ? 'Aktualisieren' : 'Speichern'}
                </button>
              </div>
            </Card>
          )
        }
        if (p.kind === 'permission') return <PermissionCard key="permission" p={p} />
        if (p.kind === 'choose') {
          return (
            <Card key="choose" icon={<KeyRound className="size-5" />} title={`Login für ${p.site} einfügen`} onClose={close}>
              <ul className="space-y-1.5">
                {p.accounts.map((a) => (
                  <li key={a.id}>
                    <button type="button" onClick={() => void api.passwords.fill(p.webContentsId, a.id)} className={`${secondary} w-full truncate text-left font-medium`}>
                      {a.username}
                    </button>
                  </li>
                ))}
              </ul>
            </Card>
          )
        }
        return (
          <Card key="otp" icon={<MailCheck className="size-5" />} title="Code aus Gmail gefunden" onClose={() => void api.otp.dismiss(p.webContentsId)}>
            <div className="mb-2 text-center text-3xl font-black tracking-[0.3em] tabular-nums">{p.code}</div>
            <p className="mb-3 truncate text-xs text-fg-muted" title={p.subject}>
              von {p.from} · „{p.subject}“
            </p>
            {!p.senderMatches && (
              <p className="mb-3 flex items-start gap-2 rounded-lg bg-danger/10 p-2 text-xs text-danger">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
                Absender passt nicht zu {p.site}. Nur einfügen, wenn du den Code hier wirklich angefordert hast.
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" className={secondary} onClick={() => void api.otp.dismiss(p.webContentsId)}>
                Nein danke
              </button>
              <button type="button" className={primary} onClick={() => void api.otp.fill(p.webContentsId)}>
                In {p.site} einfügen
              </button>
            </div>
          </Card>
        )
      })}
    </div>
  )
}

/** „Darf diese Seite Kamera/Mikrofon nutzen?“ */
function PermissionCard({ p }: { p: Extract<PagePrompt, { kind: 'permission' }> }) {
  const [remember, setRemember] = useState(!p.incognito)
  const respond = (allow: boolean): void => void window.browser.permissions.respond(p.requestId, allow, remember)
  const what = p.camera && p.microphone ? 'Kamera und Mikrofon' : p.camera ? 'deine Kamera' : 'dein Mikrofon'
  return (
    <Card icon={p.camera ? <Camera className="size-5" /> : <Mic className="size-5" />} title={`${p.site} möchte ${what} nutzen`} onClose={() => respond(false)}>
      <p className="mb-3 text-sm text-fg-muted">Erlaube das nur, wenn du gerade z. B. einen Videoanruf starten willst.</p>
      {!p.incognito && (
        <label className="mb-3 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="size-4 accent-[var(--color-accent)]" />
          Entscheidung für diese Seite merken
        </label>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" className={secondary} onClick={() => respond(false)}>
          Blockieren
        </button>
        <button type="button" className={primary} onClick={() => respond(true)}>
          Erlauben
        </button>
      </div>
    </Card>
  )
}
