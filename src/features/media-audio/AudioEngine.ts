import {
  AUDIO_SETTINGS_STORAGE_KEY,
  DEFAULT_AUDIO_SETTINGS,
  EQ_BANDS_HZ,
  type AudioEnhancerSettings
} from './types'

/**
 * Audio-Verarbeitungskette für den Mediaplayer (Grundgerüst).
 *
 * - Genau EIN AudioContext pro Engine-Instanz (Singleton über AudioEngine.get()).
 * - Automatisches Entsperren bei der ersten Nutzerinteraktion.
 * - Gain-Boost > 100 % wird IMMER von einem Brickwall-Limiter abgefangen (kein Clipping).
 * - Einstellungen liegen in localStorage, niemals in Cookies.
 *
 * Die KI-Sprachverbesserung ist als Einhängepunkt (AudioWorklet-Slot) vorbereitet;
 * das Modell muss lokal im Projekt liegen.
 */
export class AudioEngine {
  private static instance: AudioEngine | null = null
  static get(): AudioEngine {
    return (this.instance ??= new AudioEngine())
  }

  readonly ctx: AudioContext
  private readonly input: GainNode
  private readonly highpass: BiquadFilterNode
  private readonly eq: BiquadFilterNode[]
  private readonly voicePresence: BiquadFilterNode
  private readonly voiceLowCut: BiquadFilterNode
  private readonly deEsser: BiquadFilterNode
  private readonly smoother: DynamicsCompressorNode
  private readonly aiSlot: GainNode
  private readonly boost: GainNode
  private readonly limiter: DynamicsCompressorNode
  readonly analyser: AnalyserNode
  private settings: AudioEnhancerSettings
  private sources = new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>()

  private constructor() {
    this.ctx = new AudioContext({ latencyHint: 'playback' })
    const c = this.ctx

    this.input = c.createGain()
    this.highpass = this.biquad('highpass', 20, 0.707)
    this.eq = EQ_BANDS_HZ.map((f, i) =>
      this.biquad(i === 0 ? 'lowshelf' : i === EQ_BANDS_HZ.length - 1 ? 'highshelf' : 'peaking', f, 1.1)
    )
    this.voiceLowCut = this.biquad('lowshelf', 180, 0.707)
    this.voicePresence = this.biquad('peaking', 2500, 0.9)
    this.deEsser = this.biquad('peaking', 6500, 2.5)
    this.smoother = c.createDynamicsCompressor()
    this.aiSlot = c.createGain()
    this.boost = c.createGain()
    this.limiter = c.createDynamicsCompressor()
    this.limiter.knee.value = 0
    this.limiter.ratio.value = 20
    this.limiter.attack.value = 0.002
    this.analyser = c.createAnalyser()
    this.analyser.fftSize = 2048

    const chain: AudioNode[] = [
      this.input,
      this.highpass,
      ...this.eq,
      this.voiceLowCut,
      this.voicePresence,
      this.deEsser,
      this.smoother,
      this.aiSlot,
      this.boost,
      this.limiter,
      this.analyser,
      c.destination
    ]
    for (let i = 0; i < chain.length - 1; i++) chain[i].connect(chain[i + 1])

    this.settings = this.load()
    this.apply(this.settings)
    this.installUnlock()
  }

  private biquad(type: BiquadFilterType, freq: number, q: number): BiquadFilterNode {
    const f = this.ctx.createBiquadFilter()
    f.type = type
    f.frequency.value = freq
    f.Q.value = q
    f.gain.value = 0
    return f
  }

  private installUnlock(): void {
    const events = ['pointerdown', 'keydown', 'touchend'] as const
    const unlock = (): void => {
      void this.ctx.resume().then(() => {
        if (this.ctx.state === 'running') events.forEach((e) => window.removeEventListener(e, unlock, true))
      })
    }
    events.forEach((e) => window.addEventListener(e, unlock, { capture: true, passive: true }))
  }

  private load(): AudioEnhancerSettings {
    try {
      const raw = localStorage.getItem(AUDIO_SETTINGS_STORAGE_KEY)
      if (raw) return { ...DEFAULT_AUDIO_SETTINGS, ...JSON.parse(raw) }
    } catch {
      /* ignore */
    }
    return structuredClone(DEFAULT_AUDIO_SETTINGS)
  }

  /** Hängt ein <audio>/<video>-Element an die Kette (pro Element nur einmal möglich). */
  attach(media: HTMLMediaElement): void {
    if (this.sources.has(media)) return
    const src = this.ctx.createMediaElementSource(media)
    src.connect(this.input)
    this.sources.set(media, src)
  }

  getSettings(): AudioEnhancerSettings {
    return this.settings
  }

  update(patch: Partial<AudioEnhancerSettings>): void {
    this.settings = { ...this.settings, ...patch }
    localStorage.setItem(AUDIO_SETTINGS_STORAGE_KEY, JSON.stringify(this.settings))
    this.apply(this.settings)
  }

  private ramp(param: AudioParam, value: number): void {
    const t = this.ctx.currentTime
    param.cancelScheduledValues(t)
    param.setTargetAtTime(value, t, 0.03)
  }

  private apply(s: AudioEnhancerSettings): void {
    // Gain-Boost: 100 % = 1.0, max 400 %
    this.ramp(this.boost.gain, Math.min(Math.max(s.gainPercent, 0), 400) / 100)

    // Limiter (bei Boost > 100 % immer aktiv)
    const limiterOn = s.limiter.enabled || s.gainPercent > 100
    this.ramp(this.limiter.threshold, limiterOn ? s.limiter.thresholdDb : 0)
    this.limiter.ratio.value = limiterOn ? 20 : 1
    this.limiter.release.value = s.limiter.releaseMs / 1000

    // 10-Band-EQ
    this.eq.forEach((band, i) => this.ramp(band.gain, s.eq.enabled ? (s.eq.gainsDb[i] ?? 0) : 0))

    // Film-Stimmen-Booster
    const vb = s.voiceBoost.enabled ? s.voiceBoost.amount : 0
    this.ramp(this.voicePresence.gain, vb * 8)
    this.ramp(this.voiceLowCut.gain, -vb * 6)
    this.ramp(this.highpass.frequency, 20 + vb * 60)

    // Stimmen-Glätter (De-Esser + sanfte Kompression)
    const sm = s.voiceSmooth.enabled ? s.voiceSmooth.amount : 0
    this.ramp(this.deEsser.gain, -sm * 6)
    this.ramp(this.smoother.threshold, sm ? -18 - sm * 12 : 0)
    this.smoother.ratio.value = sm ? 2 + sm * 2 : 1

    // KI-Slot: Platzhalter, bis ein lokales AudioWorklet-Modell eingebunden ist
    this.ramp(this.aiSlot.gain, 1)
  }
}
