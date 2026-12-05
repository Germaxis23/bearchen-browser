import { dialog, shell, type BrowserWindow } from 'electron'
import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import type { AiApp, AiAppStatus, LaunchResult } from '@shared/types'
import { settingsStore } from './settings'

/**
 * 1-Klick-Launcher für die Desktop-Apps von Claude und Gemini.
 * Reihenfolge: in den Einstellungen konfigurierter Pfad → bekannte Installationsorte →
 * Microsoft-Store-/MSIX-Pakete (Start über shell:AppsFolder\<PackageFamilyName>!<AppId>).
 * Ist nichts installiert, öffnet die UI stattdessen die Web-Version in einem Tab.
 */

export const AI_WEB_URLS: Record<AiApp, string> = {
  claude: 'https://claude.ai',
  gemini: 'https://gemini.google.com'
}

function env(name: string): string {
  return process.env[name] ?? ''
}

function candidatePaths(app: AiApp): string[] {
  const local = env('LOCALAPPDATA')
  const pf = env('ProgramFiles')
  const pf86 = env('ProgramFiles(x86)')
  const list =
    app === 'claude'
      ? [
          join(local, 'AnthropicClaude', 'claude.exe'),
          join(local, 'AnthropicClaude', 'Claude.exe'),
          join(local, 'Programs', 'Claude', 'Claude.exe'),
          join(local, 'Programs', 'claude-desktop', 'Claude.exe'),
          join(pf, 'Claude', 'Claude.exe'),
          join(pf, 'Anthropic', 'Claude', 'Claude.exe')
        ]
      : [
          join(local, 'Programs', 'Gemini', 'Gemini.exe'),
          join(local, 'Google', 'Gemini', 'Gemini.exe'),
          join(local, 'Programs', 'Google Gemini', 'Gemini.exe'),
          join(pf, 'Google', 'Gemini', 'Gemini.exe'),
          join(pf86, 'Google', 'Gemini', 'Gemini.exe')
        ]
  // Ist eine Umgebungsvariable leer, entstünde ein relativer Pfad → verwerfen
  return list.filter((p) => isAbsolute(p))
}

function configuredPath(app: AiApp): string {
  const s = settingsStore.get()
  return (app === 'claude' ? s.claudeExePath : s.geminiExePath).trim()
}

const MSIX_PATTERNS: Record<AiApp, string> = { claude: 'Claude', gemini: '*Gemini*' }
const MSIX_PREFIX = 'shell:AppsFolder\\'
const msixCache = new Map<AiApp, { at: number; aumid: string | null }>()

/** Sucht ein installiertes MSIX-Paket und liefert dessen AUMID (PackageFamilyName!AppId). */
function findMsix(app: AiApp): Promise<string | null> {
  const cached = msixCache.get(app)
  if (cached && Date.now() - cached.at < 60_000) return Promise.resolve(cached.aumid)
  const script =
    `$p = Get-AppxPackage -Name '${MSIX_PATTERNS[app]}' | Select-Object -First 1; ` +
    `if ($p) { $a = @(($p | Get-AppxPackageManifest).Package.Applications.Application)[0].Id; ` +
    `Write-Output ($p.PackageFamilyName + '!' + $a) }`
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, timeout: 8000 },
      (err, stdout) => {
        const line = err ? '' : (stdout.trim().split(/\s+/)[0] ?? '')
        const aumid = /^[\w.-]+_[a-z0-9]+![\w.-]+$/i.test(line) ? line : null
        msixCache.set(app, { at: Date.now(), aumid })
        resolve(aumid)
      }
    )
  })
}

/** Liefert einen .exe-Pfad oder eine "shell:AppsFolder\…"-Adresse – oder null. */
export async function findExecutable(app: AiApp): Promise<string | null> {
  if (process.platform !== 'win32') return null
  const custom = configuredPath(app)
  if (custom && existsSync(custom)) return custom
  const classic = candidatePaths(app).find((p) => existsSync(p))
  if (classic) return classic
  const aumid = await findMsix(app)
  return aumid ? MSIX_PREFIX + aumid : null
}

export async function getStatus(): Promise<AiAppStatus[]> {
  return Promise.all(
    (['claude', 'gemini'] as AiApp[]).map(async (app) => {
      const exePath = await findExecutable(app)
      return { app, installed: !!exePath, exePath }
    })
  )
}

function startMsix(target: string): Promise<string> {
  return new Promise((resolve) => {
    try {
      const child = spawn('explorer.exe', [target], { detached: true, stdio: 'ignore', windowsHide: false })
      child.once('error', (e) => resolve(e.message))
      child.unref()
      setTimeout(() => resolve(''), 300)
    } catch (e) {
      resolve((e as Error).message)
    }
  })
}

export async function launch(app: AiApp, forceTab = false): Promise<LaunchResult> {
  const url = AI_WEB_URLS[app]
  if (forceTab) return { mode: 'tab', url }
  const exe = await findExecutable(app)
  if (!exe) return { mode: 'tab', url }
  // '' = Erfolg
  const error = exe.startsWith(MSIX_PREFIX) ? await startMsix(exe) : await shell.openPath(exe)
  if (error) return { mode: 'tab', url, exePath: exe, error }
  return { mode: 'desktop', url, exePath: exe }
}

export async function pickExecutable(app: AiApp, win: BrowserWindow | null): Promise<string | null> {
  const opts: Electron.OpenDialogOptions = {
    title: `${app === 'claude' ? 'Claude' : 'Gemini'}-Desktop-App auswählen`,
    properties: ['openFile'],
    filters: [{ name: 'Programme', extensions: ['exe'] }]
  }
  const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
  if (res.canceled || !res.filePaths[0]) return null
  const path = res.filePaths[0]
  settingsStore.patch(app === 'claude' ? { claudeExePath: path } : { geminiExePath: path })
  return path
}
