import { memo, useEffect, useRef, useState } from 'react'
import type { WebviewTag } from 'electron'
import type { Tab } from '@/types'

interface Props {
  tab: Tab
  active: boolean
  onUpdate: (id: string, patch: Partial<Tab>) => void
  onRef: (id: string, el: WebviewTag | null) => void
  /** Dark Mode aus → Seiten ohne eigene Hintergrundfarbe weiß zeigen (wie andere Browser). */
  lightCanvas: boolean
}

/**
 * Eine <webview> pro Tab. Inaktive Tabs bleiben gemountet (Zustand bleibt erhalten) und
 * werden per visibility versteckt – display:none führt bei Webviews zu leeren Frames.
 */
export const WebViewPane = memo(function WebViewPane({ tab, active, onUpdate, onRef, lightCanvas }: Props) {
  const ref = useRef<WebviewTag | null>(null)
  // src nur beim Erstellen setzen – spätere Navigation läuft über loadURL()
  const [initialSrc] = useState(tab.initialUrl)
  const { id } = tab

  useEffect(() => {
    const wv = ref.current
    if (!wv) return
    onRef(id, wv)

    const nav = (): void => {
      try {
        onUpdate(id, { url: wv.getURL(), canGoBack: wv.canGoBack(), canGoForward: wv.canGoForward() })
      } catch {
        /* noch nicht bereit */
      }
    }
    const handlers: Record<string, (e: Event) => void> = {
      'dom-ready': () => {
        onUpdate(id, { webContentsId: wv.getWebContentsId() })
        nav()
      },
      'did-start-loading': () => onUpdate(id, { loading: true }),
      'did-stop-loading': () => {
        onUpdate(id, { loading: false })
        nav()
      },
      'did-navigate': nav,
      'did-navigate-in-page': nav,
      'page-title-updated': (e) => onUpdate(id, { title: (e as Electron.PageTitleUpdatedEvent).title }),
      'page-favicon-updated': (e) => onUpdate(id, { favicon: (e as Electron.PageFaviconUpdatedEvent).favicons[0] }),
      'media-started-playing': () => onUpdate(id, { audible: true }),
      'media-paused': () => onUpdate(id, { audible: false }),
      'did-fail-load': (e) => {
        const ev = e as Electron.DidFailLoadEvent
        if (ev.isMainFrame && ev.errorCode !== -3) onUpdate(id, { loading: false, title: 'Seite nicht erreichbar' })
      }
    }
    for (const [name, fn] of Object.entries(handlers)) wv.addEventListener(name, fn)
    return () => {
      for (const [name, fn] of Object.entries(handlers)) wv.removeEventListener(name, fn)
      onRef(id, null)
    }
  }, [id, onUpdate, onRef])

  return (
    <webview
      ref={ref}
      src={initialSrc}
      partition={tab.partition}
      // Electron prüft nur die Existenz des Attributs; React verlangt dafür einen String
      {...({ allowpopups: 'true' } as object)}
      className={`absolute inset-0 h-full w-full ${lightCanvas ? 'bg-white' : ''} ${active ? 'visible z-10' : 'invisible pointer-events-none z-0'}`}
    />
  )
})
