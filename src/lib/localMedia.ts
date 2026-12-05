import { installMediaHelper } from '@shared/mediaHelper'
import type { DevicePrefs, MediaCommand, MediaFx, MediaStatus } from '@shared/types'

/**
 * Derselbe Medien-Helfer wie in Webseiten, hier für die Browser-Oberfläche selbst
 * (Player-Tab, Testton): gleiche Geräte, gleicher EQ, gleiche Loop-/Tempo-Befehle.
 */
type Helper = { cmd(c: MediaCommand): MediaStatus }
const KEY = Symbol.for('baerchen.media')

export function initLocalMedia(prefs: DevicePrefs, fx: MediaFx): void {
  installMediaHelper({ prefs, fx })
}

export function localMedia(cmd: MediaCommand): MediaStatus | null {
  const h = (globalThis as unknown as Record<symbol, Helper | undefined>)[KEY]
  if (!h) return null
  const s = h.cmd(cmd)
  return s.count > 0 ? s : null
}
