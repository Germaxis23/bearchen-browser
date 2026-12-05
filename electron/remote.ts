import { BrowserWindow, dialog, ipcMain, type WebContents } from 'electron'
import { spawn } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { connect as tcpConnect } from 'node:net'
import { join } from 'node:path'
import { Client, type ClientChannel } from 'ssh2'
import { WebSocketServer } from 'ws'
import { IPC, type RemoteConnection, type SshEvent } from '@shared/types'
import { JsonStore } from './store'

/**
 * Fernzugriff aus einem Tab:
 * - SSH-Konsole (ssh2) mit Host-Schlüssel-Prüfung: beim ersten Verbinden zeigt der Browser den
 *   Fingerabdruck zum Bestätigen, ändert er sich später, wird abgebrochen (Schutz vor Angriffen).
 * - Remote Desktop (RDP) über die in Windows eingebaute Remotedesktopverbindung (mstsc.exe).
 * - VNC mit Bild im Tab (noVNC): der Main-Process baut eine lokale Brücke
 *   ws://127.0.0.1:<zufälliger Port>/<Einmal-Token> → TCP zum Server.
 * - Web-Konsolen (z. B. HP iLO) öffnen einfach als normaler Tab.
 * Passwörter werden hier nie gespeichert – nur Name, Adresse, Port, Benutzer, Schlüsselpfad.
 */

const connections = new JsonStore<RemoteConnection[]>('remote-connections', [])
const knownHosts = new JsonStore<Record<string, string>>('known-hosts', {})

interface SshSession {
  client: Client
  stream: ClientChannel | null
  owner: WebContents
  hostKeyAnswer: ((ok: boolean) => void) | null
}
const sessions = new Map<string, SshSession>()

const HOST_RE = /^[a-z0-9._-]+$|^\[[0-9a-f:]+\]$|^[0-9a-f:]+$/i

function sanitize(c: Partial<RemoteConnection>): RemoteConnection | null {
  const type = (['ssh', 'rdp', 'vnc', 'web'] as const).find((t) => t === c.type)
  const name = String(c.name ?? '').trim().slice(0, 80)
  const host = String(c.host ?? '').trim().slice(0, 255)
  if (!type || !name) return null
  if (type === 'web') {
    try {
      const u = new URL(String(c.url ?? ''))
      if (!/^https?:$/.test(u.protocol)) return null
      return { id: c.id || randomUUID(), type, name, host: u.hostname, port: 0, username: '', url: u.href }
    } catch {
      return null
    }
  }
  if (!HOST_RE.test(host)) return null
  const defPort = { ssh: 22, rdp: 3389, vnc: 5900 }[type]
  const port = Math.min(65535, Math.max(1, Math.round(Number(c.port) || defPort)))
  return {
    id: c.id || randomUUID(),
    type,
    name,
    host,
    port,
    username: String(c.username ?? '').trim().slice(0, 64),
    keyPath: type === 'ssh' && c.keyPath ? String(c.keyPath).slice(0, 500) : undefined
  }
}

function send(owner: WebContents, ev: SshEvent): void {
  if (!owner.isDestroyed()) owner.send(IPC.sshEvent, ev)
}

function fingerprint(key: Buffer): string {
  return `SHA256:${createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`
}

type Handle = <T extends unknown[], R>(channel: string, fn: (win: BrowserWindow, ...args: T) => R | Promise<R>) => void

export function initRemote(handle: Handle): void {
  // ---------------------------------------------------------------- Verbindungen verwalten
  handle(IPC.remoteList, () => connections.get())
  handle(IPC.remoteSave, (_w, c: Partial<RemoteConnection>) => {
    const clean = sanitize(c)
    if (!clean) throw new Error('Bitte Name und eine gültige Adresse angeben.')
    const list = connections.get().filter((x) => x.id !== clean.id)
    const idx = connections.get().findIndex((x) => x.id === clean.id)
    list.splice(idx < 0 ? list.length : idx, 0, clean)
    return connections.set(list)
  })
  handle(IPC.remoteDelete, (_w, id: string) => connections.set(connections.get().filter((x) => x.id !== id)))
  handle(IPC.remotePickKey, async (win) => {
    const res = await dialog.showOpenDialog(win, {
      title: 'Privaten SSH-Schlüssel wählen',
      defaultPath: join(process.env.USERPROFILE ?? '', '.ssh'),
      properties: ['openFile', 'showHiddenFiles']
    })
    return res.canceled ? null : (res.filePaths[0] ?? null)
  })

  // ---------------------------------------------------------------- Remote Desktop (Windows)
  handle(IPC.remoteRdp, (_w, id: string) => {
    const c = connections.get().find((x) => x.id === id && x.type === 'rdp')
    if (!c || !HOST_RE.test(c.host)) throw new Error('Verbindung nicht gefunden.')
    const target = c.port === 3389 ? c.host : `${c.host}:${c.port}`
    spawn(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'mstsc.exe'), [`/v:${target}`], { detached: true, stdio: 'ignore' }).unref()
  })

  // ---------------------------------------------------------------- VNC-Brücke
  handle(IPC.vncOpen, async (_w, id: string) => {
    const c = connections.get().find((x) => x.id === id && x.type === 'vnc')
    if (!c) throw new Error('Verbindung nicht gefunden.')
    const token = randomBytes(18).toString('hex')
    const wss = new WebSocketServer({
      host: '127.0.0.1',
      port: 0,
      path: `/${token}`,
      maxPayload: 64 * 1024 * 1024,
      // noVNC fragt ggf. das Unterprotokoll "binary" an
      handleProtocols: (protocols) => protocols.values().next().value ?? false
    })
    await new Promise<void>((resolve) => wss.once('listening', () => resolve()))
    const port = (wss.address() as { port: number }).port
    const closeTimer = setTimeout(() => wss.close(), 30_000) // nicht benutzt → wieder zu
    wss.once('connection', (ws) => {
      clearTimeout(closeTimer)
      // nur eine Verbindung pro Token
      wss.close()
      const tcp = tcpConnect(c.port, c.host)
      tcp.on('data', (d) => ws.readyState === ws.OPEN && ws.send(d))
      ws.on('message', (d) => tcp.write(d as Buffer))
      const end = (): void => {
        tcp.destroy()
        ws.close()
      }
      tcp.on('close', end)
      tcp.on('error', end)
      ws.on('close', end)
    })
    return { url: `ws://127.0.0.1:${port}/${token}` }
  })

  // ---------------------------------------------------------------- SSH
  handle(IPC.sshConnect, async (win, id: string, cols: number, rows: number, secret: { password?: string; passphrase?: string }) => {
    const c = connections.get().find((x) => x.id === id && x.type === 'ssh')
    if (!c) throw new Error('Verbindung nicht gefunden.')
    const sessionId = randomUUID()
    const owner = win.webContents
    const client = new Client()
    const session: SshSession = { client, stream: null, owner, hostKeyAnswer: null }
    sessions.set(sessionId, session)
    const hostId = `${c.host}:${c.port}`

    let privateKey: Buffer | undefined
    if (c.keyPath) {
      try {
        privateKey = readFileSync(c.keyPath)
      } catch {
        sessions.delete(sessionId)
        throw new Error(`Schlüsseldatei nicht lesbar: ${c.keyPath}`)
      }
    }

    client
      .on('ready', () => {
        send(owner, { sessionId, type: 'status', text: 'Verbunden.' })
        client.shell({ term: 'xterm-256color', cols: cols || 80, rows: rows || 24 }, (err, stream) => {
          if (err) {
            send(owner, { sessionId, type: 'closed', text: err.message })
            return
          }
          session.stream = stream
          stream.on('data', (d: Buffer) => send(owner, { sessionId, type: 'data', text: d.toString('utf8') }))
          stream.stderr.on('data', (d: Buffer) => send(owner, { sessionId, type: 'data', text: d.toString('utf8') }))
          stream.on('close', () => {
            send(owner, { sessionId, type: 'closed', text: 'Verbindung beendet.' })
            client.end()
          })
        })
      })
      .on('keyboard-interactive', (_n, _i, _l, prompts, finish) => finish(prompts.map(() => secret?.password ?? '')))
      .on('error', (err) => {
        send(owner, { sessionId, type: 'closed', text: friendlySshError(err) })
        sessions.delete(sessionId)
      })
      .on('close', () => sessions.delete(sessionId))

    client.connect({
      host: c.host.replace(/^\[|\]$/g, ''),
      port: c.port,
      username: c.username || 'root',
      password: secret?.password || undefined,
      privateKey,
      passphrase: secret?.passphrase || undefined,
      tryKeyboard: true,
      readyTimeout: 20_000,
      keepaliveInterval: 30_000,
      hostVerifier: (key: Buffer, verify: (ok: boolean) => void) => {
        const fp = fingerprint(key)
        const known = knownHosts.get()[hostId]
        if (known === fp) return verify(true)
        if (known && known !== fp) {
          send(owner, {
            sessionId,
            type: 'closed',
            text: `WARNUNG: Der Host-Schlüssel von ${hostId} hat sich geändert (${fp}). Möglicher Angriff – Verbindung abgebrochen. Wurde der Server neu installiert, entferne den alten Schlüssel in der Verbindungsliste.`
          })
          return verify(false)
        }
        // unbekannt → Nutzer fragen
        session.hostKeyAnswer = (ok) => {
          session.hostKeyAnswer = null
          if (ok) knownHosts.patch({ [hostId]: fp })
          verify(ok)
        }
        send(owner, { sessionId, type: 'hostkey', text: fp })
      }
    })
    return sessionId
  })

  handle(IPC.sshHostKey, (_w, sessionId: string, ok: boolean) => sessions.get(sessionId)?.hostKeyAnswer?.(!!ok))
  handle(IPC.sshForgetHost, (_w, id: string) => {
    const c = connections.get().find((x) => x.id === id)
    if (!c) return
    const next = { ...knownHosts.get() }
    delete next[`${c.host}:${c.port}`]
    knownHosts.set(next)
  })
  // Tastatureingaben kommen sehr oft → ipcMain.on statt invoke, Absender wird geprüft
  ipcMain.on(IPC.sshInput, (e, sessionId: string, data: string) => {
    const s = sessions.get(sessionId)
    if (s && s.owner === e.sender && typeof data === 'string') s.stream?.write(data)
  })
  ipcMain.on(IPC.sshResize, (e, sessionId: string, cols: number, rows: number) => {
    const s = sessions.get(sessionId)
    if (s && s.owner === e.sender) s.stream?.setWindow(rows, cols, 0, 0)
  })
  handle(IPC.sshClose, (_w, sessionId: string) => {
    sessions.get(sessionId)?.client.end()
    sessions.delete(sessionId)
  })
}

function friendlySshError(err: Error & { level?: string; code?: string }): string {
  if (err.level === 'client-authentication') return 'Anmeldung fehlgeschlagen – Benutzername, Passwort oder Schlüssel stimmen nicht.'
  if (err.code === 'ECONNREFUSED') return 'Verbindung abgelehnt – läuft SSH auf dem Server und stimmt der Port?'
  if (err.code === 'ENOTFOUND') return 'Server nicht gefunden – Adresse prüfen.'
  if (err.code === 'ETIMEDOUT' || /timed out/i.test(err.message)) return 'Zeitüberschreitung – Server nicht erreichbar.'
  if (/passphrase/i.test(err.message)) return 'Der Schlüssel ist geschützt – bitte Passphrase angeben.'
  return err.message
}
