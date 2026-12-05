import { useEffect, useState } from 'react'
import { ArrowDownToLine, Camera, House, Mic, ShieldCheck, X } from 'lucide-react'
import type { Settings, ShieldStatus, SitePermission } from '@shared/types'

/** Einstellungen → Sicherheit: Schutzschild (Firewall) und Download-Prüfung. */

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

function Row({ icon, title, children, control }: { icon: React.ReactNode; title: string; children: React.ReactNode; control?: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent/15 text-accent">{icon}</div>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold">{title}</div>
        <div className="text-sm text-fg-muted">{children}</div>
      </div>
      {control}
    </div>
  )
}

const nf = new Intl.NumberFormat('de-DE')

export function SecuritySection({ settings, onChange }: { settings: Settings; onChange: (patch: Partial<Settings>) => void }) {
  const [status, setStatus] = useState<ShieldStatus | null>(null)
  const [perms, setPerms] = useState<SitePermission[]>([])
  useEffect(() => {
    void window.browser.permissions.list().then(setPerms)
  }, [])
  useEffect(() => {
    void window.browser.shield.status().then(setStatus)
  }, [settings.shieldEnabled])

  return (
    <>
      <section className="space-y-4 rounded-2xl bg-surface-1 p-5 ring-1 ring-line">
        <h2 className="text-base font-semibold">Schutzschild</h2>
        <Row
          icon={<ShieldCheck className="size-5" />}
          title="Gefährliche Seiten blockieren"
          control={<Switch label="Schutzschild" checked={settings.shieldEnabled} onChange={(v) => onChange({ shieldEnabled: v })} />}
        >
          Bekannte Schadsoftware- und Phishing-Adressen werden gestoppt, bevor sie laden – auch wenn der Werbeblocker aus ist.
          {status && (
            <span className="mt-1 block text-xs text-fg-subtle">
              {status.lists.map((l) => `${l.name}: ${nf.format(l.rules)}`).join(' · ')}
              {status.updated ? ` · Stand ${new Date(status.updated).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}` : ''}
              {` · seit Start ${nf.format(status.blocked)} blockiert`}
            </span>
          )}
        </Row>
        <Row icon={<House className="size-5" />} title="Heimnetz-Schutz">
          Webseiten aus dem Internet dürfen nicht auf Geräte in deinem Netzwerk zugreifen (Router, NAS, Server, localhost). Ist im Schutzschild enthalten.
        </Row>
      </section>

      <section className="space-y-4 rounded-2xl bg-surface-1 p-5 ring-1 ring-line">
        <h2 className="text-base font-semibold">Downloads</h2>
        <Row
          icon={<ArrowDownToLine className="size-5" />}
          title="Downloads prüfen"
          control={<Switch label="Downloads prüfen" checked={settings.downloadScan} onChange={(v) => onChange({ downloadScan: v })} />}
        >
          Jede Datei wird nach dem Download mit Windows Defender gescannt, Archive werden auf Zipbomben geprüft und getarnte Programme
          („rechnung.pdf.exe“) erkannt. Gefährliche Dateien lassen sich nicht öffnen. Außerdem markiert der Browser Downloads als „aus dem Internet“, damit Windows
          SmartScreen sie beim Start prüft.
        </Row>
      </section>
      <section className="space-y-3 rounded-2xl bg-surface-1 p-5 ring-1 ring-line">
        <h2 className="text-base font-semibold">Kamera & Mikrofon</h2>
        <p className="text-sm text-fg-muted">Webseiten müssen fragen, bevor sie Kamera oder Mikrofon nutzen. Hier siehst du, was du dir gemerkt hast.</p>
        {perms.length === 0 ? (
          <p className="text-sm text-fg-subtle">Noch keine gemerkten Entscheidungen.</p>
        ) : (
          <ul className="divide-y divide-line">
            {perms.map((p) => (
              <li key={p.origin + p.kind} className="flex items-center gap-3 py-2">
                {p.kind === 'camera' ? <Camera className="size-4 shrink-0 text-fg-muted" /> : <Mic className="size-4 shrink-0 text-fg-muted" />}
                <span className="min-w-0 flex-1 truncate text-sm">{p.origin.replace(/^https?:\/\//, '')}</span>
                <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${p.decision === 'allow' ? 'bg-ok/15 text-ok' : 'bg-danger/15 text-danger'}`}>
                  {p.decision === 'allow' ? 'Erlaubt' : 'Blockiert'}
                </span>
                <button
                  type="button"
                  onClick={() => void window.browser.permissions.remove(p.origin, p.kind).then(setPerms)}
                  className="grid size-8 place-items-center rounded-lg text-fg-muted hover:bg-surface-3 hover:text-fg"
                  aria-label={`Entscheidung für ${p.origin} vergessen`}
                  title="Vergessen – die Seite fragt beim nächsten Mal wieder"
                >
                  <X className="size-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  )
}
