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
  }

  // getUserMedia: gewählte Geräte vorgeben und die Kamera auf Wunsch verbessern
  let gumPatched = false
  const patchGum = (): void => {
    if (gumPatched || !md?.getUserMedia) return
    gumPatched = true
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
      return enhanceStream(await origGum(next))
    }
  }

  const mediaList = (): HTMLMediaElement[] => [...document.querySelectorAll<HTMLMediaElement>('video, audio')]
  const applyAllSinks = (): void => {
    for (const el of mediaList()) if (!graphs.has(el)) void applySink(el as unknown as SinkTarget)
    for (const ctx of contexts) void applySink(ctx as unknown as SinkTarget)
    if (fxCtx) void applySink(fxCtx as unknown as SinkTarget)
  }

  // ------------------------------------------------------------------ Kamera-Verbesserung
  // Eigene Kamera live verbessern: Automatik (Belichtung, Schatten, Weißabgleich – passt sich
  // laufend an das Bild an), Entrauschen, Schärfen, Weichzeichnen und Filter.
  // Läuft auf der Grafikkarte (WebGL2) über MediaStreamTrackProcessor/-Generator,
  // also auch, wenn der Tab im Hintergrund ist. Ohne diese Schnittstellen bleibt das Bild unverändert.
  type FrameProcessor = new (o: { track: MediaStreamTrack }) => { readable: ReadableStream<VideoFrame> }
  type FrameGenerator = new (o: { kind: 'video' }) => MediaStreamTrack & { writable: WritableStream<VideoFrame> }
  const MSTP = (window as unknown as { MediaStreamTrackProcessor?: FrameProcessor }).MediaStreamTrackProcessor
  const MSTG = (window as unknown as { MediaStreamTrackGenerator?: FrameGenerator }).MediaStreamTrackGenerator
  const canEnhance = (): boolean => !!(MSTP && MSTG && typeof VideoFrame !== 'undefined' && typeof OffscreenCanvas !== 'undefined')
  const camStats = { active: 0, luma: 0, gamma: 1 }

  const CAM_PRESETS: Record<string, { m: number[]; sat: number; con: number; soft: number }> = {
    none: { m: [1, 0, 0, 0, 1, 0, 0, 0, 1], sat: 1, con: 1, soft: 0 },
    warm: { m: [1.1, 0, 0, 0, 1.02, 0, 0, 0, 0.86], sat: 1.05, con: 1, soft: 0 },
    cool: { m: [0.9, 0, 0, 0, 1, 0, 0, 0, 1.12], sat: 1, con: 1, soft: 0 },
    vivid: { m: [1, 0, 0, 0, 1, 0, 0, 0, 1], sat: 1.35, con: 1.1, soft: 0 },
    bw: { m: [0.299, 0.587, 0.114, 0.299, 0.587, 0.114, 0.299, 0.587, 0.114], sat: 1, con: 1.12, soft: 0 },
    sepia: { m: [0.393, 0.769, 0.189, 0.349, 0.686, 0.168, 0.272, 0.534, 0.131], sat: 1, con: 1.02, soft: 0 },
    cinema: { m: [1.08, -0.04, -0.04, -0.02, 1, 0.02, -0.06, 0.04, 1.1], sat: 0.9, con: 1.12, soft: 0 },
    beauty: { m: [1.04, 0, 0, 0, 1, 0, 0, 0, 0.97], sat: 1.05, con: 0.98, soft: 0.55 }
  }

  const VS = `#version 300 es
in vec2 aPos; out vec2 vUv;
void main() { vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5); gl_Position = vec4(aPos, 0.0, 1.0); }`
  const FS = `#version 300 es
precision highp float;
uniform sampler2D uSrc; uniform sampler2D uPrev; uniform vec2 uTexel;
uniform float uBlack, uWhite, uGamma, uContrast, uSat, uSharpen, uSoft, uDenoise, uHasPrev;
uniform vec3 uGain; uniform mat3 uMat;
in vec2 vUv; out vec4 o;
vec3 px(vec2 d) { return texture(uSrc, vUv + d * uTexel).rgb; }
void main() {
  vec3 c = px(vec2(0.0));
  vec3 n = (px(vec2(1.5, 0.0)) + px(vec2(-1.5, 0.0)) + px(vec2(0.0, 1.5)) + px(vec2(0.0, -1.5))) * 0.25;
  if (uSoft > 0.0) {
    vec3 b = (n * 4.0 + px(vec2(3.0, 3.0)) + px(vec2(-3.0, 3.0)) + px(vec2(3.0, -3.0)) + px(vec2(-3.0, -3.0))) / 8.0;
    c = mix(c, b, uSoft * 0.85 * (1.0 - smoothstep(0.04, 0.14, length(c - b))));
  }
  c += (c - n) * uSharpen * 1.6;
  c = clamp((c - vec3(uBlack)) / max(uWhite - uBlack, 0.05), 0.0, 1.0);
  c = pow(max(c * uGain, vec3(0.0)), vec3(uGamma));
  c = (c - 0.5) * uContrast + 0.5;
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  c = clamp(uMat * mix(vec3(l), c, uSat), 0.0, 1.0);
  if (uHasPrev > 0.5) {
    vec3 p = texelFetch(uPrev, ivec2(gl_FragCoord.xy), 0).rgb;
    c = mix(c, p, uDenoise * 0.75 * (1.0 - smoothstep(0.03, 0.12, length(c - p))));
  }
  o = vec4(c, 1.0);
}`

  const enhanceTrack = (src: MediaStreamTrack): MediaStreamTrack => {
    const reader = new MSTP!({ track: src }).readable.getReader()
    const gen = new MSTG!({ kind: 'video' })
    const writer = gen.writable.getWriter()
    let canvas: OffscreenCanvas | null = null
    let gl: WebGL2RenderingContext | null = null
    let prog: WebGLProgram | null = null
    let srcTex: WebGLTexture | null = null
    const fbos: { fb: WebGLFramebuffer; tex: WebGLTexture }[] = []
    let cur = 0
    let hasPrev = false
    let frameNo = 0
    const u: Record<string, WebGLUniformLocation | null> = {}
    // geglättete Automatik-Werte
    const auto = { black: 0, white: 1, gamma: 1, wb: [1, 1, 1] }
    const statCanvas = new OffscreenCanvas(48, 27)
    const sctx = statCanvas.getContext('2d', { willReadFrequently: true })!

    const setup = (w: number, h: number): void => {
      canvas = new OffscreenCanvas(w, h)
      gl = canvas.getContext('webgl2', { premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: false, alpha: false }) as WebGL2RenderingContext | null
      if (!gl) throw new Error('WebGL2 nicht verfügbar')
      const shader = (type: number, code: string): WebGLShader => {
        const s = gl!.createShader(type)!
        gl!.shaderSource(s, code)
        gl!.compileShader(s)
        if (!gl!.getShaderParameter(s, gl!.COMPILE_STATUS)) throw new Error(gl!.getShaderInfoLog(s) ?? 'Shader')
        return s
      }
      prog = gl.createProgram()!
      gl.attachShader(prog, shader(gl.VERTEX_SHADER, VS))
      gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FS))
      gl.linkProgram(prog)
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? 'Programm')
      gl.useProgram(prog)
      const buf = gl.createBuffer()
      gl.bindBuffer(gl.ARRAY_BUFFER, buf)
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
      const loc = gl.getAttribLocation(prog, 'aPos')
      gl.enableVertexAttribArray(loc)
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0)
      for (const k of ['uSrc', 'uPrev', 'uTexel', 'uBlack', 'uWhite', 'uGamma', 'uContrast', 'uSat', 'uSharpen', 'uSoft', 'uDenoise', 'uHasPrev', 'uGain', 'uMat']) u[k] = gl.getUniformLocation(prog, k)
      const tex = (): WebGLTexture => {
        const t = gl!.createTexture()!
        gl!.bindTexture(gl!.TEXTURE_2D, t)
        gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MIN_FILTER, gl!.LINEAR)
        gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MAG_FILTER, gl!.LINEAR)
        gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_S, gl!.CLAMP_TO_EDGE)
        gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_T, gl!.CLAMP_TO_EDGE)
        return t
      }
      srcTex = tex()
      fbos.length = 0
      for (let i = 0; i < 2; i++) {
        const t = tex()
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
        const fb = gl.createFramebuffer()!
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb)
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0)
        fbos.push({ fb, tex: t })
      }
      gl.uniform1i(u.uSrc, 0)
      gl.uniform1i(u.uPrev, 1)
      hasPrev = false
    }

    /** Helligkeit und Farben messen (kleines Vorschaubild) → Zielwerte, weich nachgeführt */
    const analyse = (frame: VideoFrame): void => {
      sctx.drawImage(frame, 0, 0, 48, 27)
      const d = sctx.getImageData(0, 0, 48, 27).data
      const hist = new Array<number>(64).fill(0)
      let r = 0, g = 0, b = 0, sum = 0
      const n = d.length / 4
      for (let i = 0; i < d.length; i += 4) {
        r += d[i]
        g += d[i + 1]
        b += d[i + 2]
        const l = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255
        sum += l
        hist[Math.min(63, Math.floor(l * 64))]++
      }
      const pct = (p: number): number => {
        let acc = 0
        for (let i = 0; i < 64; i++) if ((acc += hist[i]) >= p * n) return (i + 0.5) / 64
        return 1
      }
      const mean = sum / n
      const black = Math.min(pct(0.02) * 0.9, 0.15)
      const white = Math.max(0.55, Math.min(1, pct(0.985) * 1.02))
      const leveled = Math.max(0.02, Math.min(0.98, (mean - black) / (white - black)))
      const gamma = Math.max(0.45, Math.min(1.25, Math.log(0.46) / Math.log(leveled)))
      const avg = (r + g + b) / 3
      const wb = [r, g, b].map((c) => Math.max(0.85, Math.min(1.2, 1 + ((avg / Math.max(1, c)) - 1) * 0.6)))
      const k = 0.15
      auto.black += (black - auto.black) * k
      auto.white += (white - auto.white) * k
      auto.gamma += (gamma - auto.gamma) * k
      for (let i = 0; i < 3; i++) auto.wb[i] += (wb[i] - auto.wb[i]) * k
      camStats.luma = mean
      camStats.gamma = auto.gamma
    }

    const process = (frame: VideoFrame, cam: MediaFx['camera']): VideoFrame => {
      const w = frame.displayWidth
      const h = frame.displayHeight
      if (!gl || !canvas || canvas.width !== w || canvas.height !== h) setup(w, h)
      const g = gl!
      if (cam.auto && frameNo++ % 5 === 0) analyse(frame)
      const p = CAM_PRESETS[cam.filter] ?? CAM_PRESETS.none
      const a = cam.auto ? auto : { black: 0, white: 1, gamma: 1, wb: [1, 1, 1] }
      const warm = cam.warmth * 0.12
      g.activeTexture(g.TEXTURE0)
      g.bindTexture(g.TEXTURE_2D, srcTex)
      g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, frame)
      g.activeTexture(g.TEXTURE1)
      g.bindTexture(g.TEXTURE_2D, fbos[1 - cur].tex)
      g.bindFramebuffer(g.FRAMEBUFFER, fbos[cur].fb)
      g.viewport(0, 0, w, h)
      g.uniform2f(u.uTexel, 1 / w, 1 / h)
      g.uniform1f(u.uBlack, a.black)
      g.uniform1f(u.uWhite, a.white)
      g.uniform1f(u.uGamma, Math.max(0.35, Math.min(2, a.gamma * (1 - cam.brightness * 0.4))))
      g.uniform3f(u.uGain, a.wb[0] * (1 + warm), a.wb[1], a.wb[2] * (1 - warm))
      g.uniform1f(u.uContrast, cam.contrast * p.con)
      g.uniform1f(u.uSat, cam.saturation * p.sat)
      const soft = Math.max(cam.soft, p.soft)
      g.uniform1f(u.uSoft, soft)
      g.uniform1f(u.uSharpen, cam.sharpen * (1 - soft))
      // bei wenig Licht rauscht die Kamera stärker → kräftiger glätten
      g.uniform1f(u.uDenoise, Math.min(1, cam.denoise * (cam.auto && a.gamma < 0.85 ? 1 : 0.7)))
      g.uniform1f(u.uHasPrev, hasPrev ? 1 : 0)
      g.uniformMatrix3fv(u.uMat, true, p.m)
      g.drawArrays(g.TRIANGLES, 0, 3)
      g.bindFramebuffer(g.READ_FRAMEBUFFER, fbos[cur].fb)
      g.bindFramebuffer(g.DRAW_FRAMEBUFFER, null)
      g.blitFramebuffer(0, 0, w, h, 0, 0, w, h, g.COLOR_BUFFER_BIT, g.NEAREST)
      cur = 1 - cur
      hasPrev = true
      return new VideoFrame(canvas!, { timestamp: frame.timestamp, duration: frame.duration ?? undefined })
    }

    let stopped = false
    const origStop = gen.stop.bind(gen)
    const stopAll = (): void => {
      if (stopped) return
      stopped = true
      camStats.active = Math.max(0, camStats.active - 1)
      try {
        src.stop()
      } catch {
        /* schon beendet */
      }
      void reader.cancel().catch(() => undefined)
      void writer.close().catch(() => undefined)
      gl?.getExtension('WEBGL_lose_context')?.loseContext()
      gl = null
    }
    gen.stop = () => {
      origStop()
      stopAll()
    }
    src.addEventListener('ended', () => {
      try {
        origStop()
      } catch {
        /* egal */
      }
      stopAll()
    })
    // Seiten fragen oft Kamera-Daten ab – die echten Werte der Kamera weitergeben
    gen.getSettings = () => src.getSettings()
    gen.getCapabilities = () => src.getCapabilities()
    gen.getConstraints = () => src.getConstraints()
    gen.applyConstraints = (c?: MediaTrackConstraints) => src.applyConstraints(c)
    Object.defineProperty(gen, 'label', { get: () => src.label })
    camStats.active++

    void (async () => {
      let failed = false
      while (!stopped) {
        let res: ReadableStreamReadResult<VideoFrame>
        try {
          res = await reader.read()
        } catch {
          break
        }
        if (res.done || !res.value) break
        const frame = res.value
        const cam = fx.camera
        if (failed || !cam?.enabled) {
          await writer.write(frame).catch(() => frame.close())
          continue
        }
        let out: VideoFrame | null = null
        try {
          out = process(frame, cam)
        } catch (err) {
          failed = true // z. B. kein WebGL2 → Bild unverändert weitergeben
          console.warn('[Bärchen] Kamera-Verbesserung aus:', err)
        }
        if (out) {
          frame.close()
          await writer.write(out).catch(() => out!.close())
        } else await writer.write(frame).catch(() => frame.close())
      }
      stopAll()
    })()
    return gen
  }

  /** Kamera-Spuren eines Streams durch die Verbesserung schicken (Ton bleibt unberührt). */
  const enhanceStream = (stream: MediaStream): MediaStream => {
    if (!fx.camera?.enabled || !canEnhance()) return stream
    const video = stream.getVideoTracks()
    if (!video.length) return stream
    try {
      return new MediaStream([...stream.getAudioTracks(), ...video.map(enhanceTrack)])
    } catch (err) {
      console.warn('[Bärchen] Kamera-Verbesserung nicht möglich:', err)
      return stream
    }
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
  // ------------------------------------------------------------------ Rechtsklick aufs Video
  // Rechtsklick auf ein Video → Bärchen-Menü statt dem Menü der Seite; Shift+Rechtsklick → Menü der Seite.
  // Läuft vor den Skripten der Seite, daher kann der Listener die Seiten-Menüs überspringen.
  let ctxTarget: HTMLVideoElement | null = null
  let ctxAt = 0
  window.addEventListener(
    'contextmenu',
    (e) => {
      if (e.shiftKey) return
      const v = document.elementsFromPoint(e.clientX, e.clientY).find((el): el is HTMLVideoElement => el instanceof HTMLVideoElement)
      if (!v) return
      ctxTarget = v
      ctxAt = Date.now()
      e.stopImmediatePropagation()
    },
    true
  )
  const ctxRecent = (ms: number): boolean => !!ctxTarget?.isConnected && Date.now() - ctxAt < ms

  const main = (): HTMLMediaElement | null => {
    // nach einem Rechtsklick gilt das angeklickte Video (z. B. wenn mehrere auf der Seite sind)
    if (ctxRecent(120_000)) return ctxTarget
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
        case 'context':
          // „wurde gerade auf ein Video rechtsgeklickt?“ – sonst count 0
          return ctxRecent(2000) ? status() : { ...status(), count: 0 }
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
            r[c.point] = typeof c.at === 'number' && Number.isFinite(c.at) && c.at >= 0 ? Math.min(c.at, m.duration || c.at) : m.currentTime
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
    },
    /** Kamera-Verbesserung: wie viele Kameras laufen gerade durch, gemessene Helligkeit */
    cameraStats(): { active: number; luma: number; gamma: number; supported: boolean } {
      return { ...camStats, supported: canEnhance() }
    },
    /** Standbild des aktuellen Videos als PNG (null bei Kopierschutz / fremder Quelle) */
    snapshot(): string | null {
      const v = main()
      if (!(v instanceof HTMLVideoElement) || !v.videoWidth) return null
      try {
        const c = document.createElement('canvas')
        c.width = v.videoWidth
        c.height = v.videoHeight
        c.getContext('2d')!.drawImage(v, 0, 0)
        return c.toDataURL('image/png')
      } catch {
        return null
      }
    }
  }
  Object.defineProperty(globalThis, KEY, { value: Object.freeze(api), writable: false, configurable: false, enumerable: false })

  patchDevices()
  patchGum()
  if (fx.video.enabled) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', applyVideoFx, { once: true })
    else applyVideoFx()
  }
}
