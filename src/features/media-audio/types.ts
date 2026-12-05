/**
 * KI-gestützter Mediaplayer / Audio-Verbesserung (vorbereitet).
 *
 * Signalfluss (ein AudioContext pro Player, siehe AudioEngine.ts):
 *
 *  Quelle ─► Hochpass ─► 10-Band-EQ ─► Stimmen-Booster ─► Stimmen-Glätter ─► [KI-Sprachverbesserung]
 *        ─► Gain-Boost (bis 400 %) ─► Limiter (Brickwall) ─► Analyser ─► Ausgang
 */

export const EQ_BANDS_HZ = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const
export type EqBand = (typeof EQ_BANDS_HZ)[number]

export interface EqSettings {
  enabled: boolean
  /** Gain je Band in dB (−12 … +12), Reihenfolge wie EQ_BANDS_HZ. */
  gainsDb: number[]
}

export interface VoiceBoostSettings {
  /** Film-Stimmen-Booster: hebt den Sprachbereich (≈ 1–4 kHz) an, senkt Bass-Wummern. */
  enabled: boolean
  /** 0 … 1 */
  amount: number
}

export interface VoiceSmoothSettings {
  /** Stimmen-Glätter: De-Esser + sanfte Kompression für gleichmäßige Lautheit. */
  enabled: boolean
  /** 0 … 1 */
  amount: number
}

export interface AiEnhanceSettings {
  /** KI-Sprachverbesserung (Rauschunterdrückung / Dialog-Isolation) über AudioWorklet + lokales Modell. */
  enabled: boolean
  /** Lokales ONNX-/WASM-Modell im Projekt – niemals von externen CDNs laden. */
  model: 'none' | 'rnnoise' | 'dialog-isolation'
  strength: number
}

export interface AudioEnhancerSettings {
  /** Lautstärke-Boost in Prozent: 100 = Original, bis 400. */
  gainPercent: number
  limiter: { enabled: boolean; thresholdDb: number; releaseMs: number }
  eq: EqSettings
  voiceBoost: VoiceBoostSettings
  voiceSmooth: VoiceSmoothSettings
  ai: AiEnhanceSettings
}

export const DEFAULT_AUDIO_SETTINGS: AudioEnhancerSettings = {
  gainPercent: 100,
  limiter: { enabled: true, thresholdDb: -1, releaseMs: 120 },
  eq: { enabled: false, gainsDb: EQ_BANDS_HZ.map(() => 0) },
  voiceBoost: { enabled: false, amount: 0.5 },
  voiceSmooth: { enabled: false, amount: 0.5 },
  ai: { enabled: false, model: 'none', strength: 0.5 }
}

export const EQ_PRESETS: Record<string, number[]> = {
  flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  bass: [6, 5, 4, 2, 0, 0, 0, 0, 0, 0],
  speech: [-6, -4, -2, 0, 2, 4, 5, 3, 0, -2],
  film: [3, 2, 0, -1, 1, 3, 4, 2, 1, 0],
  music: [3, 2, 1, 0, -1, 0, 1, 2, 3, 3]
}

/** localStorage-Schlüssel für die Player-Einstellungen (keine Cookies). */
export const AUDIO_SETTINGS_STORAGE_KEY = 'baerchen.audio.v1'
