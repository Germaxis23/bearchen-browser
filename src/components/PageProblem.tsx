import { ArrowLeft, CircleAlert, RotateCw, ShieldX, Snail } from 'lucide-react'

type Kind = 'crashed' | 'oom' | 'hung' | 'malware' | 'phishing'

interface Props {
  kind: Kind
  url?: string
  onRecover: () => void
  onWait: () => void
  onBack: () => void
}

/**
 * Overlay über einer Seite:
 * - abgestürzt / zu wenig RAM / hängt → „Neu laden“ statt eingefrorenem Fenster
 * - vom Schutzschild blockiert (Schadsoftware/Phishing) → Warnung mit „Zurück“
 */
export function PageProblem({ kind, url, onRecover, onWait, onBack }: Props) {
  const host = (() => {
    try {
      return url ? new URL(url).hostname : ''
    } catch {
      return ''
    }
  })()

  if (kind === 'malware' || kind === 'phishing') {
    return (
      <div className="absolute inset-0 z-30 grid place-items-center overflow-y-auto bg-[#2a0d0d]/95 p-4 backdrop-blur-md" role="alertdialog" aria-labelledby="problem-title">
        <div className="anim-rise w-full max-w-lg rounded-2xl bg-surface-1 p-6 text-center ring-1 ring-danger/40">
          <div className="mx-auto mb-4 grid size-16 place-items-center rounded-2xl bg-danger/15 text-danger">
            <ShieldX className="size-8" />
          </div>
          <h2 id="problem-title" className="text-xl font-bold">
            {kind === 'phishing' ? 'Vorsicht: gefälschte Seite' : 'Gefährliche Seite blockiert'}
          </h2>
          <p className="mt-2 text-sm text-fg-muted">
            {kind === 'phishing'
              ? 'Diese Seite ist als Phishing bekannt – sie will Passwörter, Bank- oder Kartendaten abgreifen.'
              : 'Diese Adresse ist dafür bekannt, Schadsoftware (z. B. Trojaner) zu verbreiten.'}{' '}
            Der Bärchen-Schutzschild hat sie gestoppt, bevor etwas geladen wurde.
          </p>
          {host && <p className="mt-3 break-all rounded-lg bg-surface-2 px-3 py-2 font-mono text-xs text-fg-subtle">{host}</p>}
          <button
            type="button"
            autoFocus
            onClick={onBack}
            className="mt-5 inline-flex h-11 items-center gap-2 rounded-lg bg-accent px-6 text-sm font-bold text-surface-0 hover:bg-accent-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
          >
            <ArrowLeft className="size-4" />
            Zurück in Sicherheit
          </button>
          <div className="mt-4">
            <button type="button" onClick={() => confirm(`${host} wirklich öffnen? Das kann deinem PC schaden.`) && onRecover()} className="text-xs text-fg-subtle underline hover:text-danger">
              Ich kenne das Risiko – trotzdem öffnen
            </button>
          </div>
        </div>
      </div>
    )
  }

  const text = {
    oom: { title: 'Zu wenig Arbeitsspeicher', body: 'Die Seite hat mehr RAM gebraucht, als frei war, und wurde beendet. Der Rest des Browsers läuft weiter.' },
    crashed: { title: 'Diese Seite ist abgestürzt', body: 'Kein Grund zur Sorge – die anderen Tabs sind davon nicht betroffen.' },
    hung: { title: 'Die Seite reagiert nicht', body: 'Sie ist gerade sehr beschäftigt oder hängt. Du kannst kurz warten oder sie neu starten.' }
  }[kind]
  return (
    <div className="absolute inset-0 z-30 grid place-items-center bg-surface-0/85 p-4 backdrop-blur-md" role="alertdialog" aria-labelledby="problem-title">
      <div className="anim-rise w-full max-w-md rounded-2xl bg-surface-1 p-6 text-center ring-1 ring-line">
        <div className="mx-auto mb-4 grid size-14 place-items-center rounded-2xl bg-accent/15 text-accent">
          {kind === 'hung' ? <Snail className="size-7" /> : <CircleAlert className="size-7" />}
        </div>
        <h2 id="problem-title" className="text-lg font-bold">
          {text.title}
        </h2>
        <p className="mt-2 text-sm text-fg-muted">{text.body}</p>
        <div className="mt-5 flex justify-center gap-2">
          {kind === 'hung' && (
            <button type="button" onClick={onWait} className="h-11 rounded-lg bg-surface-3 px-4 text-sm font-semibold hover:bg-surface-4">
              Warten
            </button>
          )}
          <button
            type="button"
            autoFocus
            onClick={onRecover}
            className="flex h-11 items-center gap-2 rounded-lg bg-accent px-5 text-sm font-bold text-surface-0 hover:bg-accent-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
          >
            <RotateCw className="size-4" />
            Neu laden
          </button>
        </div>
      </div>
    </div>
  )
}
