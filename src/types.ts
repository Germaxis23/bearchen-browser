import type { PdfFile, RemoteConnection } from '@shared/types'

export type TabKind = 'web' | 'settings' | 'remote' | 'ssh' | 'vnc' | 'player' | 'pdf'

export interface Tab {
  id: string
  kind: TabKind
  partition: string
  /** URL, mit der die Webview erstellt wurde (wird danach nicht mehr geändert). */
  initialUrl: string
  url: string
  title: string
  favicon?: string
  loading: boolean
  audible: boolean
  muted: boolean
  canGoBack: boolean
  canGoForward: boolean
  webContentsId?: number
  blocked: number
  /** Tab schläft: Webseite entladen, um Arbeitsspeicher zu sparen; lädt beim Anklicken neu. */
  sleeping?: boolean
  /** Seite abgestürzt / hängt */
  problem?: 'crashed' | 'oom' | 'hung' | 'malware' | 'phishing'
  /** blockierte Adresse (Schutzschild) */
  problemUrl?: string
  /** ssh/vnc: die Verbindung dieses Tabs */
  remote?: RemoteConnection
  /** pdf: geöffnete Datei (null = leeres PDF-Werkzeug) */
  pdf?: PdfFile | null
  /** pdf: ungespeicherte Änderungen */
  dirty?: boolean
}

export type SettingsSection = 'general' | 'quicklinks' | 'devices' | 'themes' | 'adblock' | 'security' | 'extensions' | 'ai' | 'passwords' | 'updates' | 'info'
