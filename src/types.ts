export type TabKind = 'web' | 'settings'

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
}

export type SettingsSection = 'general' | 'themes' | 'adblock' | 'extensions' | 'ai' | 'updates'
