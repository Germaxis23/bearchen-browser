/// <reference lib="dom" />
import type { DevicePrefs, DeviceRef, MediaCommand, MediaFx, MediaStatus } from './types'
/**
 * Medien-Helfer: läuft in der Hauptwelt jeder Webseite (eingesetzt vom Webseiten-Preload über
 * contextBridge.executeInMainWorld, bevor Skripte der Seite starten). Die Funktion muss
 * vollständig in sich geschlossen sein – sie wird als Text in die Seite kopiert.
 *
 * - Geräte: Lautsprecher/Kopfhörer (setSinkId), Mikrofon und Kamera (getUserMedia-Vorgabe).
 *   Zuordnung über den Gerätenamen, weil Geräte-IDs je Webseite verschieden sind.
 *   Ohne Auswahl bleibt alles beim Windows-Standard und nichts wird verändert.
 * - Klang: ein AudioContext pro Seite, Kette Quelle → 10-Band-EQ → Stimmen-Booster →
 *   Lautstärke-Boost → Limiter (kein Übersteuern) → Ausgang.
 *   Nicht bei kopiergeschützten (DRM) oder fremden Medien ohne Freigabe – die würden sonst stumm.
 * - Bild: Helligkeit, Kontrast, Farbe, Schärfen (CSS-/SVG-Filter).
 * - Wiedergabe: Loop, A–B-Loop, Tempo, Bild-in-Bild, Springen.
 *
 * Steuerung: der Main-Process ruft globalThis[Symbol.for('baerchen.media')].cmd(...) auf.
 */

export function installMediaHelper(initial: { prefs: DevicePrefs; fx: MediaFx }): void {
  const KEY = Symbol.for('baerchen.media')
  if ((globalThis as Record<symbol, unknown>)[KEY]) return
  const EQ_HZ = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]
  const md = navigator.mediaDevices
  let prefs = initial.prefs
  let fx = initial.fx

  // ------------------------------------------------------------------ Geräte
  const resolve = async (kind: MediaDeviceKind, ref: DeviceRef | null): Promise<string | null> => {
    if (!ref || !md) return null
    try {
      const same = (await md.enumerateDevices()).filter((d) => d.kind === kind && d.label === ref.label && d.deviceId !== 'default' && d.deviceId !== 'communications')
      return (same[ref.nth] ?? same[0])?.deviceId ?? null
    } catch {
      return null
    }
  }

  const contexts = new Set<AudioContext>()
  type SinkTarget = { setSinkId(id: string): Promise<void>; sinkId?: unknown }
  const applySink = async (t: SinkTarget): Promise<void> => {
    const id = (await resolve('audiooutput', prefs.output)) ?? ''
    if (typeof t.sinkId === 'string' && t.sinkId === id) return
    try {
      await t.setSinkId(id)
    } catch {
      /* Gerät weg oder nicht erlaubt → Standard bleibt */
    }
  }

  let patched = false
  const patchDevices = (): void => {
    if (patched || (!prefs.output && !prefs.input && !prefs.camera)) return
    patched = true
    const origPlay = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement, ...args: []) {
      if (prefs.output && !graphs.has(this)) void applySink(this as unknown as SinkTarget)
      return origPlay.apply(this, args)
    }
    const Orig = window.AudioContext
    if (Orig) {
      const Patched = class extends Orig {
        constructor(opts?: AudioContextOptions) {
          super(opts)
          contexts.add(this)
          if (prefs.output) void applySink(this as unknown as SinkTarget)
        }
      }
      Object.defineProperty(Patched, 'name', { value: 'AudioContext' })
      window.AudioContext = Patched
      ;(window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext = Patched
    }
    if (md?.getUserMedia) {
      const origGum = md.getUserMedia.bind(md)
      md.getUserMedia = async (c?: MediaStreamConstraints) => {
        let next: MediaStreamConstraints = { ...(c ?? {}) }
        const add = async (key: 'audio' | 'video', kind: MediaDeviceKind, ref: DeviceRef | null): Promise<void> => {
          const v = next[key]
          if (!v || !ref || (typeof v === 'object' && v.deviceId)) return // Seite hat selbst gewählt
          const id = await resolve(kind, ref)
          if (id) next = { ...next, [key]: { ...(typeof v === 'object' ? v : {}), deviceId: { ideal: id } } }
        }
        await add('audio', 'audioinput', prefs.input)
        await add('video', 'videoinput', prefs.camera)
        return origGum(next)
      }
    }
  }

  const mediaList = (): HTMLMediaElement[] => [...document.querySelectorAll<HTMLMediaElement>('video, audio')]
  const applyAllSinks = (): void => {
    for (const el of mediaList()) if (!graphs.has(el)) void applySink(el as unknown as SinkTarget)
    for (const ctx of contexts) void applySink(ctx as unknown as SinkTarget)
    if (fxCtx) void applySink(fxCtx as unknown as SinkTarget)
  }

  // ------------------------------------------------------------------ Klang
  let fxCtx: AudioContext | null = null
  let chainIn: GainNode | null = null
  let eqNodes: BiquadFilterNode[] = []
  let voiceLow: BiquadFilterNode | null = null
  let voicePresence: BiquadFilterNode | null = null
  let boost: GainNode | null = null
  const graphs = new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>()
  const NativeAC = window.AudioContext

  /** Klang lässt sich nur bei eigenen/freigegebenen Medien ohne Kopierschutz bearbeiten. */
  const canProcess = (el: HTMLMediaElement): boolean => {
    if (el.mediaKeys) return false // DRM (Netflix, Disney+ …)
    const src = el.currentSrc || el.src
    if (!src || src.startsWith('blob:') || src.startsWith('data:')) return true
    try {
      return new URL(src, location.href).origin === location.origin || !!el.crossOrigin
    } catch {
      return false
    }
  }

  const ensureChain = (): AudioContext => {
    if (fxCtx) return fxCtx
    const c = new NativeAC({ latencyHint: 'playback' })
    fxCtx = c
    const biquad = (type: BiquadFilterType, f: number, q: number): BiquadFilterNode => {
      const b = c.createBiquadFilter()
      b.type = type
      b.frequency.value = f
      b.Q.value = q
      return b
    }
    chainIn = c.createGain()
    eqNodes = EQ_HZ.map((f, i) => biquad(i === 0 ? 'lowshelf' : i === EQ_HZ.length - 1 ? 'highshelf' : 'peaking', f, 1.1))
    voiceLow = biquad('lowshelf', 180, 0.707)
    voicePresence = biquad('peaking', 2500, 0.9)
    boost = c.createGain()
    const limiter = c.createDynamicsCompressor()
    limiter.threshold.value = -1
    limiter.knee.value = 0
    limiter.ratio.value = 20
    limiter.attack.value = 0.002
    limiter.release.value = 0.12
    let node: AudioNode = chainIn
    for (const n of [...eqNodes, voiceLow, voicePresence, boost, limiter]) {
      node.connect(n)
      node = n
    }
    limiter.connect(c.destination)
    if (prefs.output) void applySink(c as unknown as SinkTarget)
    // Wiedergabe startet nach Nutzeraktion – Kontext dann mitstarten
    const resume = (): void => void (c.state !== 'running' && c.resume().catch(() => undefined))
    document.addEventListener('play', resume, true)
    for (const e of ['pointerdown', 'keydown']) window.addEventListener(e, resume, { capture: true, passive: true })
    return c
  }

  const applyFxParams = (): void => {
    if (!fxCtx) return
    const t = fxCtx.currentTime
    const set = (p: AudioParam, v: number): void => {
      p.cancelScheduledValues(t)
      p.setTargetAtTime(v, t, 0.03)
    }
    const on = fx.audio.enabled
    eqNodes.forEach((n, i) => set(n.gain, on ? Math.max(-12, Math.min(12, fx.audio.eq[i] ?? 0)) : 0))
    const v = on ? Math.max(0, Math.min(1, fx.audio.voice)) : 0
    set(voiceLow!.gain, -6 * v)
    set(voicePresence!.gain, 7 * v)
    set(boost!.gain, on ? Math.max(1, Math.min(3, fx.audio.boost / 100)) : 1)
  }

  const attach = (el: HTMLMediaElement): void => {
    if (!fx.audio.enabled || graphs.has(el) || !canProcess(el)) return
    try {
      const c = ensureChain()
      const src = c.createMediaElementSource(el)
      src.connect(chainIn!)
      graphs.set(el, src)
      applyFxParams()
      if (!el.paused) void c.resume().catch(() => undefined)
    } catch {
      /* schon an einen anderen Kontext gebunden */
    }
  }

  // ------------------------------------------------------------------ Bild
  const FILTER_ID = 'baerchen-sharpen'
  const STYLE_ID = 'baerchen-video-fx'
  const applyVideoFx = (): void => {
    let style = document.getElementById(STYLE_ID)
    const v = fx.video
    if (!v.enabled) {
      style?.remove()
      return
    }
    if (v.sharpen > 0 && !document.getElementById(FILTER_ID)) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
      svg.setAttribute('width', '0')
      svg.setAttribute('height', '0')
      svg.style.position = 'absolute'
      svg.innerHTML = `<filter id="${FILTER_ID}"><feConvolveMatrix order="3" preserveAlpha="true" kernelMatrix="0 -1 0 -1 5 -1 0 -1 0"/></filter>`
      document.documentElement.appendChild(svg)
    }
    const k = Math.max(0, Math.min(1, v.sharpen))
    document.getElementById(FILTER_ID)?.querySelector('feConvolveMatrix')?.setAttribute('kernelMatrix', `0 ${-k} 0 ${-k} ${1 + 4 * k} ${-k} 0 ${-k} 0`)
    const filter = `brightness(${v.brightness}) contrast(${v.contrast}) saturate(${v.saturation})${k > 0 ? ` url(#${FILTER_ID})` : ''}`
    if (!style) {
      style = document.createElement('style')
      style.id = STYLE_ID
      ;(document.head ?? document.documentElement).appendChild(style)
    }
    style.textContent = `video { filter: ${filter} !important; }`
  }

  // ------------------------------------------------------------------ Wiedergabe
  const ab = new WeakMap<HTMLMediaElement, { a: number | null; b: number | null }>()
  const main = (): HTMLMediaElement | null => {
    const list = mediaList().filter((m) => m.duration > 0 || !m.paused)
    return (
      list.find((m) => !m.paused) ??
      list.sort((x, y) => (y as HTMLVideoElement).clientWidth * (y as HTMLVideoElement).clientHeight - (x as HTMLVideoElement).clientWidth * (x as HTMLVideoElement).clientHeight)[0] ??
      null
    )
  }
  document.addEventListener(
    'timeupdate',
    (e) => {
      const el = e.target as HTMLMediaElement
      const r = ab.get(el)
      if (r && r.a !== null && r.b !== null && el.currentTime >= r.b) el.currentTime = r.a
    },
    true
  )

  const status = (): MediaStatus => {
    const m = main()
    const r = m ? ab.get(m) : undefined
    return {
      count: mediaList().length,
      fxBlocked: !!m && !canProcess(m),
      fxActive: !!m && graphs.has(m) && fxCtx?.state === 'running',
      playing: !!m && !m.paused,
      loop: !!m?.loop,
      rate: m?.playbackRate ?? 1,
      a: r?.a ?? null,
      b: r?.b ?? null,
      time: m?.currentTime ?? 0,
      duration: Number.isFinite(m?.duration) ? (m?.duration ?? 0) : 0,
      pip: !!document.pictureInPictureElement
    }
  }

  // neue/abspielende Medien erfassen (auch per autoplay)
  document.addEventListener(
    'play',
    (e) => {
      const el = e.target as HTMLMediaElement
      attach(el)
      if (prefs.output && !graphs.has(el)) void applySink(el as unknown as SinkTarget)
    },
    true
  )

  const api = {
    cmd(c: MediaCommand): MediaStatus {
      const m = main()
      switch (c.type) {
        case 'devices':
          prefs = c.prefs
          patchDevices()
          applyAllSinks()
          break
        case 'fx':
          fx = c.fx
          if (fx.audio.enabled) mediaList().forEach(attach)
          applyFxParams()
          applyVideoFx()
          break
        case 'loop':
          if (m) m.loop = c.on
          break
        case 'rate':
          if (m) m.playbackRate = Math.max(0.25, Math.min(4, c.rate))
          break
        case 'ab': {
          if (!m) break
          const r = ab.get(m) ?? { a: null, b: null }
          if (c.point === 'clear') ab.delete(m)
          else {
            r[c.point] = m.currentTime
            if (r.a !== null && r.b !== null && r.b <= r.a) [r.a, r.b] = [r.b, r.a]
            ab.set(m, r)
          }
          break
        }
        case 'seek':
          if (m) m.currentTime = Math.max(0, Math.min(m.duration || Infinity, m.currentTime + c.delta))
          break
        case 'toggle':
          if (m) void (m.paused ? m.play().catch(() => undefined) : m.pause())
          break
        case 'pip': {
          if (document.pictureInPictureElement) void document.exitPictureInPicture().catch(() => undefined)
          else {
            const v = mediaList().find((x): x is HTMLVideoElement => x instanceof HTMLVideoElement && (!x.paused || x.duration > 0))
            void v?.requestPictureInPicture().catch(() => undefined)
          }
          break
        }
      }
      return status()
    }
  }
  Object.defineProperty(globalThis, KEY, { value: Object.freeze(api), writable: false, configurable: false, enumerable: false })

  patchDevices()
  if (fx.video.enabled) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', applyVideoFx, { once: true })
    else applyVideoFx()
  }
}
