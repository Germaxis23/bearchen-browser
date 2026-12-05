import { nativeTheme, type WebContents } from 'electron'

/**
 * Dark Mode für alle Webseiten (an/aus).
 *
 * Stufe 1 – "prefers-color-scheme: dark": Seiten mit eigenem Dunkel-Design (Google, YouTube,
 *   GitHub, Wikipedia …) schalten sauber in ihren echten Dark Mode.
 * Stufe 2 – Seiten, die danach immer noch hell sind, werden per Farbumkehr abgedunkelt.
 *   Bilder, Videos, Canvas und Iframes werden zurückgedreht und behalten ihre Farben.
 *
 * Unauffällig für Seiten: Die Helligkeitsprüfung läuft in einer isolierten JS-Welt
 * (für Seitenskripte unsichtbar) und das CSS ist ein Nutzer-Stylesheet (nicht im DOM).
 */

const ISOLATED_WORLD = 1337

const INVERT_CSS = `
html { filter: invert(1) hue-rotate(180deg) !important; background-color: #fff !important; }
img, video, picture, canvas, iframe, embed, object, svg image,
[style*="background-image"], [style*="background: url"] {
  filter: invert(1) hue-rotate(180deg) !important;
}
`

/** Liefert true, wenn die Seite (trotz prefers-color-scheme: dark) hell ist. */
const DETECT_LIGHT = `(() => {
  const lum = (el) => {
    if (!el) return null
    const m = getComputedStyle(el).backgroundColor.match(/[\\d.]+/g)
    if (!m) return null
    const [r, g, b, a = 1] = m.map(Number)
    if (a < 0.1) return null
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
  }
  const l = lum(document.body) ?? lum(document.documentElement) ?? 1
  return l > 0.5
})()`

class DarkMode {
  private enabled = false
  private contents = new Set<WebContents>()
  private inserted = new Map<number, string>()
  /** Prüfungen pro Tab nacheinander ausführen (sonst doppelt eingefügtes CSS). */
  private queue = new Map<number, Promise<void>>()

  setEnabled(on: boolean): void {
    this.enabled = on
    nativeTheme.themeSource = on ? 'dark' : 'light'
    for (const wc of this.contents) this.schedule(wc)
  }

  private schedule(wc: WebContents): void {
    const prev = this.queue.get(wc.id) ?? Promise.resolve()
    const next = prev.then(() => this.evaluate(wc))
    this.queue.set(wc.id, next)
    void next.finally(() => {
      if (this.queue.get(wc.id) === next) this.queue.delete(wc.id)
    })
  }

  attach(wc: WebContents): void {
    if (this.contents.has(wc)) return
    this.contents.add(wc)
    const id = wc.id
    const check = (): void => this.schedule(wc)
    // Neue Seite → altes Stylesheet ist mit dem Dokument verschwunden
    wc.on('did-start-navigation', (d) => {
      if (d.isMainFrame && !d.isSameDocument) this.inserted.delete(id)
    })
    wc.on('dom-ready', check)
    wc.on('did-stop-loading', () => {
      check()
      // viele Seiten schalten ihr Dunkel-Design erst nach dem Laden per JS um
      setTimeout(check, 1200)
    })
    wc.on('did-navigate-in-page', check)
    wc.once('destroyed', () => {
      this.contents.delete(wc)
      this.inserted.delete(id)
      this.queue.delete(id)
    })
  }

  private async evaluate(wc: WebContents): Promise<void> {
    if (wc.isDestroyed()) return
    const key = this.inserted.get(wc.id)
    try {
      if (!this.enabled) {
        if (key) {
          this.inserted.delete(wc.id)
          await wc.removeInsertedCSS(key)
        }
        return
      }
      const url = wc.getURL()
      if (!/^https?:/i.test(url)) return
      // computed backgroundColor ignoriert CSS-Filter → misst immer die echte Seitenfarbe
      const light = (await wc.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [{ code: DETECT_LIGHT }])) as boolean
      if (light && !key) {
        const k = await wc.insertCSS(INVERT_CSS, { cssOrigin: 'user' })
        this.inserted.set(wc.id, k)
      } else if (!light && key) {
        this.inserted.delete(wc.id)
        await wc.removeInsertedCSS(key)
      }
    } catch {
      /* Seite wurde währenddessen verlassen */
    }
  }
}

export const darkMode = new DarkMode()
