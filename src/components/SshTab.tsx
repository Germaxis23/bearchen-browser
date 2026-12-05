import { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import { RotateCw, ShieldQuestion, SquareTerminal } from 'lucide-react'
import type { RemoteConnection } from '@shared/types'

/** SSH-Konsole in einem Tab (xterm.js ↔ ssh2 im Main-Process). */

interface Props {
  conn: RemoteConnection
  active: boolean
}

type Phase = 'login' | 'connecting' | 'hostkey' | 'open' | 'closed'

export function SshTab({ conn, active }: Props) {
  const api = window.browser.remote
  const box = useRef<HTMLDivElement>(null)
  const term = useRef<Terminal | null>(null)
  const fit = useRef<FitAddon | null>(null)
  const session = useRef<string | null>(null)
  const [phase, setPhase] = useState<Phase>(conn.keyPath ? 'connecting' : 'login')
  const [password, setPassword] = useState('')
  const [fingerprint, setFingerprint] = useState('')
  const [message, setMessage] = useState('')

  // Terminal einmalig aufbauen
  useEffect(() => {
    const t = new Terminal({
      fontFamily: 'Cascadia Mono, Consolas, monospace',
      fontSize: 14,
      cursorBlink: true,
      theme: { background: '#0b0d11', foreground: '#e6e8ec', cursor: '#f5a524', selectionBackground: '#f5a52455' }
    })
    const f = new FitAddon()
    t.loadAddon(f)
    t.open(box.current!)
    f.fit()
    term.current = t
    fit.current = f
    t.onData((d) => session.current && api.sshInput(session.current, d))
    t.onResize(({ cols, rows }) => session.current && api.sshResize(session.current, cols, rows))
    const off = api.onSsh((e) => {
      if (e.sessionId !== session.current) return
      if (e.type === 'data') t.write(e.text)
      else if (e.type === 'hostkey') {
        setFingerprint(e.text)
        setPhase('hostkey')
      } else if (e.type === 'status') {
        setPhase('open')
        t.focus()
      } else if (e.type === 'closed') {
        setMessage(e.text)
        setPhase('closed')
        t.write(`\r\n\x1b[33m${e.text}\x1b[0m\r\n`)
      }
    })
    const ro = new ResizeObserver(() => f.fit())
    ro.observe(box.current!)
    if (conn.keyPath) void connect('')
    return () => {
      off()
      ro.disconnect()
      if (session.current) void api.sshClose(session.current)
      t.dispose()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (active) {
      fit.current?.fit()
      if (phase === 'open') term.current?.focus()
    }
  }, [active, phase])

  async function connect(secret: string): Promise<void> {
    setPhase('connecting')
    setMessage('')
    term.current?.write(`\x1b[90mVerbinde mit ${conn.username || 'root'}@${conn.host}:${conn.port} …\x1b[0m\r\n`)
    try {
      const t = term.current!
      session.current = await api.sshConnect(conn.id, t.cols, t.rows, conn.keyPath ? { passphrase: secret } : { password: secret })
    } catch (e) {
      setMessage((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
      setPhase('closed')
    }
    setPassword('')
  }

  return (
    <div className={`absolute inset-0 flex flex-col bg-surface-0 ${active ? 'visible z-20' : 'invisible z-0'}`}>
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line px-3 text-xs text-fg-muted">
        <SquareTerminal className="size-4 text-accent" />
        <span className="font-semibold text-fg">{conn.name}</span>
        <span>
          {conn.username || 'root'}@{conn.host}:{conn.port}
        </span>
        <span className={`ml-auto rounded-full px-2 py-0.5 ${phase === 'open' ? 'bg-ok/15 text-ok' : 'bg-surface-3'}`}>
          {{ login: 'Anmeldung', connecting: 'Verbinde …', hostkey: 'Bestätigung nötig', open: 'Verbunden', closed: 'Getrennt' }[phase]}
        </span>
      </div>
      <div ref={box} className="min-h-0 flex-1 p-2" />

      {(phase === 'login' || phase === 'hostkey' || phase === 'closed') && (
        <div className="absolute inset-0 top-9 grid place-items-center bg-surface-0/80 p-4 backdrop-blur-sm">
          <div className="anim-rise w-full max-w-sm rounded-2xl bg-surface-1 p-5 ring-1 ring-line">
            {phase === 'login' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  void connect(password)
                }}
              >
                <h2 className="mb-1 font-semibold">Anmelden bei {conn.name}</h2>
                <p className="mb-3 text-sm text-fg-muted">
                  Passwort für {conn.username || 'root'}@{conn.host} – wird nicht gespeichert.
                </p>
                <input
                  type="password"
                  autoFocus
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="h-11 w-full rounded-lg bg-surface-2 px-3 text-base ring-1 ring-line focus:outline-none focus:ring-2 focus:ring-accent"
                  aria-label="Passwort"
                />
                <button type="submit" className="mt-3 h-11 w-full rounded-lg bg-accent font-bold text-surface-0 hover:bg-accent-strong">
                  Verbinden
                </button>
              </form>
            )}
            {phase === 'hostkey' && (
              <>
                <ShieldQuestion className="mb-2 size-7 text-accent" />
                <h2 className="mb-1 font-semibold">Erste Verbindung zu {conn.host}</h2>
                <p className="mb-3 text-sm text-fg-muted">Prüfe den Fingerabdruck des Servers. Stimmt er (z. B. mit dem in der Server-Konsole), wird er gemerkt.</p>
                <code className="mb-4 block break-all rounded-lg bg-surface-2 p-2 text-xs">{fingerprint}</code>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      void api.sshHostKey(session.current!, false)
                      setPhase('closed')
                    }}
                    className="h-10 flex-1 rounded-lg bg-surface-3 text-sm hover:bg-surface-4"
                  >
                    Abbrechen
                  </button>
                  <button
                    type="button"
                    autoFocus
                    onClick={() => {
                      void api.sshHostKey(session.current!, true)
                      setPhase('connecting')
                    }}
                    className="h-10 flex-1 rounded-lg bg-accent text-sm font-bold text-surface-0 hover:bg-accent-strong"
                  >
                    Vertrauen
                  </button>
                </div>
              </>
            )}
            {phase === 'closed' && (
              <>
                <h2 className="mb-1 font-semibold">Verbindung getrennt</h2>
                {message && <p className="mb-3 text-sm text-fg-muted">{message}</p>}
                <button
                  type="button"
                  autoFocus
                  onClick={() => (conn.keyPath ? void connect('') : setPhase('login'))}
                  className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-accent text-sm font-bold text-surface-0 hover:bg-accent-strong"
                >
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
