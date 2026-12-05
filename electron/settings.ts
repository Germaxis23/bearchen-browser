import { DEFAULT_FILTER_LISTS, DEFAULT_SETTINGS, type Settings } from '@shared/types'
import { JsonStore } from './store'

/** Persistente Browser-Einstellungen (userData/settings.json – keine Cookies). */
class SettingsStore extends JsonStore<Settings> {
  constructor() {
    super('settings', DEFAULT_SETTINGS)
    // neue Standard-Filterlisten in bestehende Konfigurationen übernehmen
    const known = new Set(this.get().filterLists.map((l) => l.id))
    const missing = DEFAULT_FILTER_LISTS.filter((l) => !known.has(l.id))
    if (missing.length) this.patch({ filterLists: [...this.get().filterLists, ...missing] })
    // ältere Versionen kennen die Kamera-Verbesserung noch nicht
    const fx = this.get().mediaFx
    // neue Kamera-Felder mit Standardwerten auffüllen
    if (fx && (!fx.camera || Object.keys(DEFAULT_SETTINGS.mediaFx.camera).some((k) => !(k in fx.camera))))
      this.patch({ mediaFx: { ...fx, camera: { ...DEFAULT_SETTINGS.mediaFx.camera, ...(fx.camera ?? {}) } } })
  }
}

let instance: SettingsStore | null = null

/** Lazy, weil app.getPath('userData') erst nach dem App-Namen feststeht. */
export const settingsStore = {
  get: (): Settings => (instance ??= new SettingsStore()).get(),
  patch: (p: Partial<Settings>): Settings => (instance ??= new SettingsStore()).patch(p)
}
