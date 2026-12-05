import { Download, LoaderCircle, RefreshCw, X } from 'lucide-react'
import { useState } from 'react'
import type { UpdateState } from '@shared/types'

export function UpdateBanner({ state }: { state: UpdateState }) {
  const [dismissed, setDismissed] = useState<string | null>(null)
  const visible = ['available', 'downloading', 'downloaded'].includes(state.status)
  if (!visible || dismissed === `${state.status}:${state.version}`) return null

  return (
    <div role="status" aria-live="polite" className="flex items-center gap-3 border-b border-accent/30 bg-accent/10 px-4 py-1.5 text-[13px] text-fg">
      {state.status === 'downloaded' ? (
        <Download className="size-4 text-accent" />
      ) : (
        <LoaderCircle className="size-4 animate-spin text-accent motion-reduce:animate-none" />
      )}
      <span className="flex-1">
        {state.status === 'downloaded'
          ? `Version ${state.version} ist bereit zur Installation.`
          : state.status === 'downloading'
            ? `Update ${state.version ?? ''} wird geladen … ${state.percent ?? 0} %`
            : `Neue Version ${state.version ?? ''} gefunden – Download startet.`}
      </span>
      {state.status === 'downloaded' && (
        <button
          type="button"
          onClick={() => void window.browser.updater.install()}
          className="flex h-7 items-center gap-1.5 rounded-lg bg-accent px-3 font-semibold text-surface-0 hover:bg-accent-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          <RefreshCw className="size-3.5" />
          Update installieren & neu starten
        </button>
      )}
      <button
        type="button"
        onClick={() => setDismissed(`${state.status}:${state.version}`)}
        className="grid size-7 place-items-center rounded-lg text-fg-muted hover:bg-surface-3"
        aria-label="Hinweis ausblenden"
      >
        <X className="size-4" />
      </button>
    </div>
  )
}
