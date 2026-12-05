import { useEffect, useRef, useState } from 'react'
import RFB from '@novnc/novnc'
import { Maximize, Monitor, RotateCw } from 'lucide-react'
import type { RemoteConnection } from '@shared/types'

/** VNC-Desktop mit Bild im Tab (noVNC über lokale Brücke im Main-Process). */

interface Props {
  conn: RemoteConnection
  active: boolean
}

export function VncTab({ conn, active }: Props) {
  const screen = useRef<HTMLDivElement>(null)
  const rfb = useRef<RFB | null>(null)
  const [state, setState] = useState<'connecting' | 'password' | 'open' | 'closed'>('connecting')
  const [message, setMessage] = useState('')
  const [password, setPassword] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    setState('connecting')
    void window.browser.remote
      .vnc(conn.id)
      .then(({ url }) => {
        if (cancelled || !screen.current) return
        const r = new RFB(screen.current, url)
        r.scaleViewport = true
        r.resizeSession = false
        r.background = '#0b0d11'
        r.addEventListener('connect', () => setState('open'))
        r.addEventListener('disconnect', (e: CustomEvent<{ clean: boolean }>) => {
          setMessage(e.detail.clean ? 'Verbindung beendet.' : 'Verbindung verloren oder abgelehnt.')
          setState('closed')
        })
        r.addEventListener('credentialsrequired', () => setState('password'))
        r.addEventListener('securityfailure', (e: CustomEvent<{ reason?: string }>) => setMessage(e.detail.reason ? `Anmeldung abgelehnt: ${e.detail.reason}` : 'Anmeldung abgelehnt.'))
        rfb.current = r
      })
      .catch((e: Error) => {
        setMessage(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
        setState('closed')
      })
    return () => {
      cancelled = true
      rfb.current?.disconnect()
      rfb.current = null
    }
  }, [conn.id, attempt])

  useEffect(() => {
    if (active && state === 'open') rfb.current?.focus()
  }, [active, state])

  return (
    <div className={`absolute inset-0 flex flex-col bg-surface-0 ${active ? 'visible z-20' : 'invisible z-0'}`}>
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line px-3 text-xs text-fg-muted">
        <Monitor className="size-4 text-accent" />
        <span className="font-semibold text-fg">{conn.name}</span>
        <span>
          {conn.host}:{conn.port}
        </span>
        <button type="button" onClick={() => rfb.current?.sendCtrlAltDel()} disabled={state !== 'open'} className="ml-auto h-7 rounded-md bg-surface-3 px-2 hover:bg-surface-4 disabled:opacity-40">
          Strg+Alt+Entf
        </button>
        <button type="button" onClick={() => void screen.current?.requestFullscreen()} className="grid size-7 place-items-center rounded-md hover:bg-surface-3" aria-label="Vollbild" title="Vollbild">
          <Maximize className="size-4" />
        </button>
      </div>
      <div ref={screen} className="min-h-0 flex-1" />

      {state !== 'open' && (
        <div className="absolute inset-0 top-9 grid place-items-center bg-surface-0/80 p-4 backdrop-blur-sm">
          <div className="anim-rise w-full max-w-sm rounded-2xl bg-surface-1 p-5 text-center ring-1 ring-line">
            {state === 'connecting' && <p className="text-sm text-fg-muted">Verbinde mit {conn.host} …</p>}
            {state === 'password' && (
              <form
                className="text-left"
                onSubmit={(e) => {
                  e.preventDefault()
                  rfb.current?.sendCredentials({ password })
                  setPassword('')
                  setState('connecting')
                }}
              >
                <h2 className="mb-1 font-semibold">VNC-Passwort für {conn.name}</h2>
                <p className="mb-3 text-sm text-fg-muted">Wird nicht gespeichert.</p>
                <input
                  type="password"
                  autoFocus
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="h-11 w-full rounded-lg bg-surface-2 px-3 text-base ring-1 ring-line focus:outline-none focus:ring-2 focus:ring-accent"
                  aria-label="VNC-Passwort"
                />
                <button type="submit" className="mt-3 h-11 w-full rounded-lg bg-accent font-bold text-surface-0 hover:bg-accent-strong">
                  Verbinden
                </button>
              </form>
            )}
            {state === 'closed' && (
              <>
                <p className="mb-3 text-sm text-fg-muted">{message || 'Getrennt.'}</p>
                <button type="button" onClick={() => setAttempt((a) => a + 1)} className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-accent text-sm font-bold text-surface-0 hover:bg-accent-strong">
                  <RotateCw className="size-4" /> Neu verbinden
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
