import { useEffect, useState } from 'react'
import { Globe, KeyRound, Monitor, Pencil, Plus, Server, SquareTerminal, Trash2, X } from 'lucide-react'
import type { RemoteConnection } from '@shared/types'

/**
 * Fernzugriff-Seite (Tab „bärchen://fernzugriff“): gespeicherte Server und Verbindungsarten.
 * SSH → Konsole im Tab, VNC → Bild im Tab, RDP → Windows-Remotedesktop, Web → Web-Konsole (z. B. HP iLO).
 */

interface Props {
  onOpenSession: (c: RemoteConnection) => void
  onOpenUrl: (url: string) => void
}

const TYPES: { id: RemoteConnection['type']; label: string; hint: string; icon: typeof Server; port: number }[] = [
  { id: 'ssh', label: 'SSH-Konsole', hint: 'Nur Text – Linux, Router, Server', icon: SquareTerminal, port: 22 },
  { id: 'rdp', label: 'Remote Desktop', hint: 'Windows-Server mit Bild (öffnet Windows-Remotedesktop)', icon: Monitor, port: 3389 },
  { id: 'vnc', label: 'VNC-Desktop', hint: 'Bild im Tab – Linux-Desktops, Proxmox, ESXi', icon: Monitor, port: 5900 },
  { id: 'web', label: 'Web-Konsole', hint: 'z. B. HP iLO, iDRAC, Proxmox-Oberfläche', icon: Globe, port: 0 }
]

const input = 'h-10 w-full rounded-lg bg-surface-2 px-3 text-sm ring-1 ring-line placeholder:text-fg-subtle focus:outline-none focus:ring-2 focus:ring-accent'
const empty: Partial<RemoteConnection> = { type: 'ssh', name: '', host: '', port: 22, username: '' }

export function RemotePage({ onOpenSession, onOpenUrl }: Props) {
  const api = window.browser.remote
  const [list, setList] = useState<RemoteConnection[]>([])
  const [form, setForm] = useState<Partial<RemoteConnection> | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    void api.list().then(setList)
  }, [])

  const save = async (): Promise<void> => {
    try {
      setList(await api.save(form!))
      setForm(null)
      setError('')
    } catch (e) {
      setError((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    }
  }

  const connect = async (c: RemoteConnection): Promise<void> => {
    setNotice('')
    if (c.type === 'web' && c.url) onOpenUrl(c.url)
    else if (c.type === 'rdp') {
      await api.rdp(c.id)
      setNotice(`Windows-Remotedesktop für ${c.name} wird geöffnet – dort meldest du dich an.`)
    } else onOpenSession(c)
  }

  const set = (patch: Partial<RemoteConnection>): void => setForm((f) => ({ ...f, ...patch }))

  return (
    <div className="absolute inset-0 z-20 overflow-y-auto bg-surface-0 p-4 text-fg md:p-8">
      <div className="mx-auto max-w-3xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2 text-2xl font-bold">
              <Server className="size-6 text-accent" /> Fernzugriff
            </h1>
            <p className="text-sm text-fg-muted">Deine Server per SSH-Konsole, Remote Desktop, VNC oder Web-Konsole. Passwörter werden nicht gespeichert.</p>
          </div>
          <button type="button" onClick={() => setForm({ ...empty })} className="flex h-10 items-center gap-2 rounded-lg bg-accent px-4 text-sm font-bold text-surface-0 hover:bg-accent-strong">
            <Plus className="size-4" /> Neue Verbindung
          </button>
        </div>

        {notice && <p className="rounded-lg bg-accent/10 p-3 text-sm text-accent">{notice}</p>}

        {form && (
          <section className="space-y-3 rounded-2xl bg-surface-1 p-5 ring-1 ring-line">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold">{form.id ? 'Verbindung bearbeiten' : 'Neue Verbindung'}</h2>
              <button type="button" onClick={() => setForm(null)} className="grid size-8 place-items-center rounded-lg text-fg-muted hover:bg-surface-3" aria-label="Schließen">
                <X className="size-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {TYPES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => set({ type: t.id, port: t.port || form.port })}
                  className={`flex items-start gap-2 rounded-xl p-3 text-left ring-1 ${form.type === t.id ? 'bg-accent/10 ring-accent' : 'bg-surface-2 ring-line hover:bg-surface-3'}`}
                >
                  <t.icon className={`mt-0.5 size-4 shrink-0 ${form.type === t.id ? 'text-accent' : 'text-fg-muted'}`} />
                  <span>
                    <span className="block text-sm font-semibold">{t.label}</span>
                    <span className="block text-xs text-fg-muted">{t.hint}</span>
                  </span>
                </button>
              ))}
            </div>
            <form
              className="grid grid-cols-1 gap-2 sm:grid-cols-6"
              onSubmit={(e) => {
                e.preventDefault()
                void save()
              }}
            >
              <input className={`${input} sm:col-span-6`} placeholder="Name, z. B. HP Server Keller" value={form.name ?? ''} onChange={(e) => set({ name: e.target.value })} aria-label="Name" />
              {form.type === 'web' ? (
                <input className={`${input} sm:col-span-6`} placeholder="https://192.168.1.20 (iLO-Adresse)" value={form.url ?? ''} onChange={(e) => set({ url: e.target.value })} aria-label="Adresse" />
              ) : (
                <>
                  <input className={`${input} sm:col-span-4`} placeholder="Adresse, z. B. 192.168.1.20 oder server.local" value={form.host ?? ''} onChange={(e) => set({ host: e.target.value })} aria-label="Adresse" />
                  <input className={`${input} sm:col-span-2`} type="number" min={1} max={65535} placeholder="Port" value={form.port ?? ''} onChange={(e) => set({ port: Number(e.target.value) })} aria-label="Port" />
                  {form.type === 'ssh' && (
                    <>
                      <input className={`${input} sm:col-span-2`} placeholder="Benutzer (z. B. root)" value={form.username ?? ''} onChange={(e) => set({ username: e.target.value })} aria-label="Benutzer" />
                      <div className="flex gap-2 sm:col-span-4">
                        <input className={input} placeholder="Schlüsseldatei (optional)" value={form.keyPath ?? ''} onChange={(e) => set({ keyPath: e.target.value })} aria-label="Schlüsseldatei" />
                        <button type="button" onClick={() => void api.pickKey().then((p) => p && set({ keyPath: p }))} className="flex h-10 shrink-0 items-center gap-1.5 rounded-lg bg-surface-3 px-3 text-sm hover:bg-surface-4">
                          <KeyRound className="size-4" /> Wählen
                        </button>
                      </div>
                    </>
                  )}
                </>
              )}
              {error && <p className="text-sm text-danger sm:col-span-6">{error}</p>}
              <div className="flex justify-end gap-2 sm:col-span-6">
                <button type="button" onClick={() => setForm(null)} className="h-10 rounded-lg bg-surface-3 px-4 text-sm hover:bg-surface-4">
                  Abbrechen
                </button>
                <button type="submit" className="h-10 rounded-lg bg-accent px-5 text-sm font-bold text-surface-0 hover:bg-accent-strong">
                  Speichern
                </button>
              </div>
            </form>
          </section>
        )}

        {list.length === 0 && !form && (
          <div className="rounded-2xl bg-surface-1 p-8 text-center ring-1 ring-line">
            <Server className="mx-auto mb-3 size-10 text-fg-subtle" />
            <p className="font-semibold">Noch keine Server eingetragen</p>
            <p className="mt-1 text-sm text-fg-muted">Tipp für HP-Server: trag die iLO-Adresse als „Web-Konsole“ ein – dort gibt es die Fernsteuerung mit Bild, auch wenn das System nicht läuft.</p>
          </div>
        )}

        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {list.map((c) => {
            const t = TYPES.find((x) => x.id === c.type)!
            return (
              <li key={c.id} className="flex flex-col rounded-2xl bg-surface-1 p-4 ring-1 ring-line">
                <div className="flex items-start gap-3">
                  <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent/15 text-accent">
                    <t.icon className="size-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold">{c.name}</div>
                    <div className="truncate text-xs text-fg-muted">
                      {t.label} · {c.type === 'web' ? c.url : `${c.username ? `${c.username}@` : ''}${c.host}:${c.port}`}
                    </div>
                  </div>
                  <button type="button" onClick={() => setForm({ ...c })} className="grid size-8 place-items-center rounded-lg text-fg-muted hover:bg-surface-3" aria-label={`${c.name} bearbeiten`}>
                    <Pencil className="size-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => confirm(`${c.name} löschen?`) && void api.remove(c.id).then(setList)}
                    className="grid size-8 place-items-center rounded-lg text-fg-muted hover:bg-surface-3 hover:text-danger"
                    aria-label={`${c.name} löschen`}
                  >
                    <Trash2 className="size-4" />
                  </button>
                </div>
                <div className="mt-3 flex gap-2">
                  <button type="button" onClick={() => void connect(c)} className="h-10 flex-1 rounded-lg bg-accent text-sm font-bold text-surface-0 hover:bg-accent-strong">
                    Verbinden
                  </button>
                  {c.type === 'ssh' && (
                    <button
                      type="button"
                      title="Gemerkten Host-Schlüssel vergessen (nach Neuinstallation des Servers)"
                      onClick={() => void api.sshForgetHost(c.id).then(() => setNotice(`Host-Schlüssel von ${c.name} vergessen – beim nächsten Verbinden wird neu gefragt.`))}
                      className="h-10 rounded-lg bg-surface-3 px-3 text-xs hover:bg-surface-4"
                    >
                      Schlüssel vergessen
                    </button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}
