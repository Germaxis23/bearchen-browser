import { useEffect, useMemo, useState } from 'react'
import { Archive, Ban, Cpu, HatGlasses, KeyRound, Moon, Server, Shield, TvMinimalPlay, type LucideIcon } from 'lucide-react'
import logo from '@/assets/logo.svg'

/**
 * Animierter Willkommens-Bildschirm.
 * - Erster Start nach der Installation: Begrüßung + wichtigste Funktionen.
 * - Nach einem Update: "Aktualisiert auf vX" + Neuerungen dieser Version.
 * Welche Version zuletzt begrüßt wurde, steht in localStorage (keine Cookies).
 */

const SEEN_KEY = 'baerchen.welcome.version'

interface Feature {
  icon: LucideIcon
  title: string
  text: string
}

const FEATURES: Feature[] = [
  { icon: Shield, title: 'Werbeblocker eingebaut', text: 'Werbung und Tracker werden blockiert, bevor sie laden.' },
  { icon: Moon, title: 'Dark Mode für alles', text: 'Jede Webseite dunkel – per Mond-Symbol an und aus.' },
  { icon: HatGlasses, title: 'Inkognito mit Shift', text: 'Shift + Klick auf „+“ öffnet ein privates Fenster.' },
  { icon: Ban, title: 'Kein Tracking', text: 'Keine Telemetrie, keine Analyse – deine Daten bleiben bei dir.' }
]

/** Neuerungen der aktuellen Version (bei jedem Release anpassen). */
const WHATS_NEW: Feature[] = [
  { icon: KeyRound, title: 'Passwörter & Gmail-Codes', text: 'Logins verschlüsselt merken, Einmalcodes aus Gmail mit einem Klick einfügen.' },
  { icon: Shield, title: 'Schutzschild & Download-Prüfung', text: 'Blockiert Schadseiten, prüft Downloads mit Defender und auf Zipbomben.' },
  { icon: Server, title: 'Fernzugriff', text: 'SSH-Konsole, VNC und Remote Desktop für deine Server – direkt im Tab.' },
  { icon: TvMinimalPlay, title: 'Mail & Medien-Menüs', text: 'Über Mail-/Medien-Knopf fahren: Postfächer und Streaming-Dienste wählen.' },
  { icon: Archive, title: 'Archiv-Werkzeug', text: 'Entpackt zip, 7z und rar, packt zip und 7z – im Download-Menü.' },
  { icon: Cpu, title: 'Speicher sparen', text: 'Hintergrund-Tabs schlafen, RAM- und Festplattenverlauf unter Info.' }
]

/** Aufsteigende Honig-Tropfen im Hintergrund (zufällig, aber pro Mount stabil). */
function HoneyDrops() {
  const drops = useMemo(
    () =>
      Array.from({ length: 18 }, (_, i) => ({
        id: i,
        left: Math.random() * 100,
        size: 4 + Math.random() * 10,
        delay: Math.random() * 6,
        duration: 7 + Math.random() * 7
      })),
    []
  )
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      {drops.map((d) => (
        <span
          key={d.id}
          className="anim-honey absolute rounded-full bg-accent/60 blur-[1px]"
          style={{
            left: `${d.left}%`,
            bottom: -20,
            width: d.size,
            height: d.size,
            animationDelay: `${d.delay}s`,
            animationDuration: `${d.duration}s`
          }}
        />
      ))}
    </div>
  )
}

export function WelcomeScreen() {
  const [version, setVersion] = useState<string | null>(null)
  const [mode, setMode] = useState<'install' | 'update' | null>(null)
  const [leaving, setLeaving] = useState(false)

  useEffect(() => {
    // Inkognito-Fenster nicht begrüßen
    if (window.browser.window.incognitoPartition) return
    void window.browser.app.info().then(({ version: v }) => {
      const seen = localStorage.getItem(SEEN_KEY)
      if (seen === v) return
      setVersion(v)
      setMode(seen ? 'update' : 'install')
    })
  }, [])

  if (!mode || !version) return null

  const close = (): void => {
    localStorage.setItem(SEEN_KEY, version)
    setLeaving(true)
    setTimeout(() => setMode(null), 350)
  }
  const items = mode === 'install' ? FEATURES : WHATS_NEW

  return (
    <div
      className={`fixed inset-0 z-[60] grid place-items-center overflow-y-auto bg-surface-0/80 p-4 backdrop-blur-xl ${leaving ? 'anim-leave' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="welcome-title"
      onKeyDown={(e) => e.key === 'Escape' && close()}
    >
      <HoneyDrops />
      <div className="relative w-full max-w-2xl py-8 text-center">
        {/* Logo mit pulsierendem Honig-Glühen */}
        <div className="relative mx-auto mb-6 size-32 md:size-36">
          <div className="anim-glow absolute -inset-8 rounded-full bg-accent/40 blur-3xl" aria-hidden />
          <img src={logo} alt="" className="anim-bear relative size-full drop-shadow-2xl" draggable={false} />
        </div>

        <p className="anim-rise text-sm font-semibold uppercase tracking-[0.2em] text-accent" style={{ animationDelay: '0.35s' }}>
          {mode === 'install' ? 'Installation abgeschlossen' : `Aktualisiert auf Version ${version}`}
        </p>
        <h1 id="welcome-title" className="anim-rise mt-2 text-4xl font-black tracking-tight md:text-5xl" style={{ animationDelay: '0.45s' }}>
          <span className="anim-shimmer">{mode === 'install' ? 'Willkommen im Bärchen Browser' : 'Frisch aus dem Honigtopf'}</span>
        </h1>
        <p className="anim-rise mx-auto mt-3 max-w-md text-base text-fg-muted" style={{ animationDelay: '0.55s' }}>
          {mode === 'install' ? 'Schnell, privat und ganz deins. Das ist schon alles drin:' : 'Das ist neu in dieser Version:'}
        </p>

        <ul className="mt-8 grid grid-cols-1 gap-3 text-left sm:grid-cols-2">
          {items.map(({ icon: Icon, title, text }, i) => (
            <li
              key={title}
              className="anim-rise flex gap-3 rounded-2xl bg-surface-1/80 p-4 ring-1 ring-white/10 backdrop-blur transition-transform hover:-translate-y-0.5"
              style={{ animationDelay: `${0.7 + i * 0.12}s` }}
            >
              <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent/15 text-accent">
                <Icon className="size-5" />
              </div>
              <div>
                <div className="font-semibold">{title}</div>
                <div className="text-sm text-fg-muted">{text}</div>
              </div>
            </li>
          ))}
        </ul>

        <button
          type="button"
          autoFocus
          onClick={close}
          className="anim-rise mt-8 h-12 rounded-full bg-accent px-8 text-base font-bold text-surface-0 shadow-lg shadow-accent/30 transition hover:scale-105 hover:bg-accent-strong focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-accent/40 active:scale-95"
          style={{ animationDelay: `${0.75 + items.length * 0.12}s` }}
        >
          Los geht’s
        </button>
      </div>
    </div>
  )
}
