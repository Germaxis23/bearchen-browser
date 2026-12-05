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
  // Eigene Kamera live verbessern – komplett auf der Grafikkarte (WebGL2) über
  // MediaStreamTrackProcessor/-Generator, also auch, wenn der Tab im Hintergrund ist.
  //
  // Ablauf je Bild:
  //  1. Flimmerschutz: Zeilenhelligkeit mit dem zeitlichen Mittel vergleichen (Neonlicht-Streifen)
  //  2. Entrauschen: kantenbewahrend im Bild + bewegungsabhängig über mehrere Bilder
  //  3. Analyse: kleines Vorschaubild (256×…) → Belichtung/Weißabgleich und an den KI-Helfer
  //  4. KI (eigenes unsichtbares Fenster, MediaPipe): Person/Haut/Haare + Gesichter
  //  5. Licht: Gesamtbelichtung, Gesicht/Person extra (auch bei Gegenlicht), lokale Anpassung
  //     (Nachtsicht & HDR: dunkle Bereiche heller, helle zurückhalten), weiche Lichter
  //  6. Haut glätten (nur Haut laut KI, Augen und Mund bleiben scharf), Schärfen
  //  7. Hintergrund weichzeichnen oder ersetzen (Maske an Bildkanten ausgerichtet)
  //  8. Bildausschnitt: Zoom, Auto-Framing (folgt dem Gesicht), Spiegeln/Drehen
  //  9. KI-Hochskalierung (FSRCNN, neuronales Netz als Shader) beim Hineinzoomen
  // 10. Filter
  // Ohne die nötigen Schnittstellen bleibt das Bild unverändert; ohne KI-Helfer läuft alles
  // außer Hintergrund/Framing/Gesichtslicht weiter.
  type FrameProcessor = new (o: { track: MediaStreamTrack }) => { readable: ReadableStream<VideoFrame> }
  type FrameGenerator = new (o: { kind: 'video' }) => MediaStreamTrack & { writable: WritableStream<VideoFrame> }
  const MSTP = (window as unknown as { MediaStreamTrackProcessor?: FrameProcessor }).MediaStreamTrackProcessor
  const MSTG = (window as unknown as { MediaStreamTrackGenerator?: FrameGenerator }).MediaStreamTrackGenerator
  const canEnhance = (): boolean => !!(MSTP && MSTG && typeof VideoFrame !== 'undefined' && typeof OffscreenCanvas !== 'undefined')
  const camStats = { active: 0, luma: 0, gain: 1, ai: false, gpu: false, ms: 0, person: 0, faces: 0, superRes: false, frames: 0, reads: 0, sent: 0, results: 0 }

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

  // ---- Verbindung zum KI-Bildhelfer (eine pro Seite, alle Kameras der Seite teilen sie)
  type VisionResult = { t: 'result'; id: number; w: number; h: number; mask: ArrayBuffer | null; faces: number[]; ms: number }
  type SrWeights = Record<string, { shape: number[]; data: number[] }>
  const vision = {
    port: null as MessagePort | null,
    ready: false,
    asked: 0,
    seq: 0,
    pending: new Map<number, { at: number; cb: (r: VisionResult | null) => void }>(),
    sr: null as SrWeights | null,
    /** erstes Ergebnis da (vorher lädt der Helfer noch seine Modelle – das dauert einige Sekunden) */
    warm: false,
    bg: new Map<string, ImageBitmap | 'loading' | 'missing'>()
  }
  const dropVision = (): void => {
    try {
      vision.port?.close()
    } catch {
      /* egal */
    }
    vision.port = null
    vision.ready = false
    camStats.ai = false
    for (const p of vision.pending.values()) p.cb(null)
    vision.pending.clear()
  }
  window.addEventListener(
    'message',
    (ev) => {
      if (ev.source !== window || !(ev.data as { baerchenVisionPort?: boolean } | null)?.baerchenVisionPort || !ev.ports[0]) return
      ev.stopImmediatePropagation() // die Seite selbst bekommt den Port nicht zu sehen
      dropVision()
      const port = ev.ports[0]
      vision.port = port
      port.onmessage = (e: MessageEvent) => {
        const m = e.data as { t: string; id?: number | string; gpu?: boolean; json?: string; buf?: ArrayBuffer | null }
        if (!m) return
        if (m.t === 'ready') {
          vision.ready = true
          camStats.ai = true
          camStats.gpu = !!m.gpu
          if (!vision.sr) port.postMessage({ t: 'sr' })
        } else if (m.t === 'result' || m.t === 'error') {
          const p = vision.pending.get(Number(m.id))
          if (p) {
            vision.pending.delete(Number(m.id))
            p.cb(m.t === 'result' ? (m as unknown as VisionResult) : null)
          }
        } else if (m.t === 'sr' && m.json) {
          try {
            vision.sr = JSON.parse(m.json) as SrWeights
          } catch {
            /* ohne Hochskalierung weiter */
          }
        } else if (m.t === 'bg') {
          const id = String(m.id)
          if (!m.buf) vision.bg.set(id, 'missing')
          else
            createImageBitmap(new Blob([m.buf]), { imageOrientation: 'flipY' }).then(
              (b) => vision.bg.set(id, b),
              () => vision.bg.set(id, 'missing')
            )
        }
      }
      port.addEventListener('close', dropVision)
    },
    true
  )
  const wantVision = (): void => {
    if (vision.port) return
    const now = Date.now()
    if (now - vision.asked < 4000) return
    vision.asked = now
    window.postMessage({ baerchenVision: 'want' }, '*')
  }

  // ---- Shader
  const VS = `#version 300 es
in vec2 aPos; out vec2 vUv;
void main() { vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }`
  const HEAD = `#version 300 es
precision highp float; precision highp int;
in vec2 vUv; out vec4 o;
float lum(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
`
  // Konvention: Kamerabild, Analysebild und KI-Maske liegen „von oben nach unten“ im Speicher,
  // alle anderen Zwischenbilder wie in OpenGL üblich „von unten nach oben“.

  /** 1 Flimmerschutz: mittlere Helligkeit je Zeilenband */
  const FS_ROW = `${HEAD}
uniform sampler2D uSrc; uniform float uRows;
void main() {
  float y0 = (gl_FragCoord.y - 0.5) / uRows, y1 = (gl_FragCoord.y + 0.5) / uRows;
  vec3 s = vec3(0.0);
  for (int i = 0; i < 24; i++) for (int j = 0; j < 3; j++) {
    vec2 p = vec2((float(i) + 0.5) / 24.0, mix(y0, y1, (float(j) + 0.5) / 3.0));
    s += texture(uSrc, vec2(p.x, 1.0 - p.y)).rgb;
  }
  o = vec4(s / 72.0, 1.0);
}`
  const FS_EMA = `${HEAD}
uniform sampler2D uPrev, uCur; uniform float uK;
void main() { ivec2 p = ivec2(gl_FragCoord.xy); o = mix(texelFetch(uPrev, p, 0), texelFetch(uCur, p, 0), uK); }`

  /** 2 Entrauschen (vor dem Aufhellen – sonst würde das Rauschen mit verstärkt) */
  const FS_DEN = `${HEAD}
uniform sampler2D uSrc, uPrev, uRowCur, uRowAvg;
uniform vec2 uTexel; uniform float uFlicker, uSpatial, uTemporal, uSigma, uHasPrev, uRadius;
vec3 src(vec2 uv) { return texture(uSrc, vec2(uv.x, 1.0 - uv.y)).rgb; }
void main() {
  float g = 1.0;
  if (uFlicker > 0.5) {
    float a = lum(texture(uRowAvg, vec2(0.5, vUv.y)).rgb), c = lum(texture(uRowCur, vec2(0.5, vUv.y)).rgb);
    g = clamp(a / max(c, 0.004), 0.88, 1.12);
  }
  vec3 c = src(vUv) * g;
  // dunkle Stellen werden später am stärksten aufgehellt → dort kräftiger glätten
  float dark = 1.0 - smoothstep(0.04, 0.3, lum(c));
  if (uSpatial > 0.0) {
    float s = uSigma * (2.5 + 1.5 * dark);
    float rs = 1.0 / (2.0 * s * s + 1e-5);
    vec3 acc = c; float ws = 1.0;
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 0.785398;
      vec2 d = vec2(cos(a), sin(a)) * uTexel * uRadius;
      vec3 s1 = src(vUv + d * 1.2) * g, s2 = src(vUv + d * 2.8) * g;
      vec3 e1 = s1 - c, e2 = s2 - c;
      float w1 = exp(-dot(e1, e1) * rs), w2 = exp(-dot(e2, e2) * rs) * 0.6;
      acc += s1 * w1 + s2 * w2; ws += w1 + w2;
    }
    c = mix(c, acc / ws, min(1.0, uSpatial * (1.0 + 0.6 * dark)));
  }
  if (uHasPrev > 0.5 && uTemporal > 0.0) {
    vec3 p = texelFetch(uPrev, ivec2(gl_FragCoord.xy), 0).rgb;
    // Vorbild auf den Wertebereich der aktuellen Nachbarschaft begrenzen (wie bei TAA):
    // bewegte Kanten können so keine Schlieren oder Geisterbilder hinterlassen
    vec3 mn = c, mx = c;
    for (int i = 0; i < 4; i++) {
      float a = float(i) * 1.570796 + 0.785398;
      vec3 s = src(vUv + vec2(cos(a), sin(a)) * uTexel * 1.5) * g;
      mn = min(mn, s); mx = max(mx, s);
    }
    float e = uSigma * 0.8;
    vec3 pc = clamp(p, mn - e, mx + e);
    float moved = length(p - pc) + length(c - pc) * 0.5;
    float still = 1.0 - smoothstep(uSigma * 0.8, uSigma * 2.2 + 0.01, moved);
    c = mix(c, pc, min(0.85, uTemporal) * still);
  }
  o = vec4(c, 1.0);
}`

  /** 3 Analysebild (von oben nach unten, damit es direkt als Bild an die KI geht) */
  const FS_ANA = `${HEAD}
uniform sampler2D uD; uniform vec2 uStep;
void main() {
  vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
  vec3 s = vec3(0.0);
  for (int i = 0; i < 4; i++) for (int j = 0; j < 4; j++) s += texture(uD, uv + (vec2(float(i), float(j)) - 1.5) * uStep).rgb;
  o = vec4(s / 16.0, 1.0);
}`

  /** 5+6 Licht, Haut, Schärfe */
  const FS_MAIN = `${HEAD}
uniform sampler2D uD, uA, uMask;
uniform vec2 uTexel; uniform float uScale, uHasMask;
uniform float uBlack, uWhite; uniform vec3 uGain;
uniform float uExpo, uPerson, uHdr;
uniform float uSoft, uSharpen;
uniform vec4 uEyes; uniform vec3 uMouth; uniform float uEyeR;
vec3 D(vec2 uv) { return texture(uD, uv).rgb; }
float lev(float l) { return clamp((l - uBlack) / max(uWhite - uBlack, 0.05), 0.0, 1.0); }
void main() {
  vec2 uvA = vec2(vUv.x, 1.0 - vUv.y);
  vec3 c0 = D(vUv), c = c0;
  vec4 m = uHasMask > 0.5 ? texture(uMask, uvA) : vec4(1.0, 0.0, 0.0, 0.0);
  float skinAmt = 0.0;
  if (uSoft > 0.0) {
    float lc = lum(c), rr = 1.0 / (2.0 * 0.045 * 0.045);
    vec3 acc = c; float ws = 1.0;
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 0.785398 + 0.39;
      vec2 d = vec2(cos(a), sin(a)) * uTexel * uScale;
      vec3 s1 = D(vUv + d * 2.5), s2 = D(vUv + d * 5.5);
      float e1 = lum(s1) - lc, e2 = lum(s2) - lc;
      float w1 = exp(-e1 * e1 * rr), w2 = exp(-e2 * e2 * rr) * 0.8;
      acc += s1 * w1 + s2 * w2; ws += w1 + w2;
    }
    vec3 b = acc / ws;
    float skin = uHasMask > 0.5 ? smoothstep(0.3, 0.8, m.g) : 1.0 - smoothstep(0.04, 0.14, length(c - b));
    float prot = 1.0;
    if (uEyeR > 0.0) {
      vec2 asp = vec2(uTexel.y / uTexel.x, 1.0);
      prot = min(smoothstep(uEyeR * 0.6, uEyeR * 1.3, length((vUv - uEyes.xy) * asp)), smoothstep(uEyeR * 0.6, uEyeR * 1.3, length((vUv - uEyes.zw) * asp)));
      prot = min(prot, smoothstep(uMouth.z * 0.6, uMouth.z * 1.3, length((vUv - uMouth.xy) * asp)));
    }
    skinAmt = uSoft * skin * prot;
    c = mix(c, b, 0.9 * skinAmt);
  }
  if (uSharpen > 0.0) {
    vec3 n = (D(vUv + vec2(uTexel.x, 0.0)) + D(vUv - vec2(uTexel.x, 0.0)) + D(vUv + vec2(0.0, uTexel.y)) + D(vUv - vec2(0.0, uTexel.y))) * 0.25;
    c += (c0 - n) * uSharpen * 1.4 * (1.0 - 0.85 * skinAmt);
  }
  c = clamp((c - vec3(uBlack)) / max(uWhite - uBlack, 0.05), 0.0, 1.0) * uGain;
  float L = max(lum(c), 1e-4);
  // lokale Helligkeit kantenbewahrend aus drei Auflösungen – verhindert helle Säume an Kanten
  float lg = log(L + 0.02);
  float l1 = lev(lum(textureLod(uA, uvA, 1.0).rgb)), l2 = lev(lum(textureLod(uA, uvA, 2.5).rgb)), l3 = lev(lum(textureLod(uA, uvA, 4.0).rgb));
  float d1 = log(l1 + 0.02) - lg, d2 = log(l2 + 0.02) - lg, d3 = log(l3 + 0.02) - lg;
  float w1 = exp(-d1 * d1 * 4.0), w2 = exp(-d2 * d2 * 4.0) * 0.8, w3 = exp(-d3 * d3 * 4.0) * 0.6;
  float Lloc = (l1 * w1 + l2 * w2 + l3 * w3 + L * 0.05) / (w1 + w2 + w3 + 0.05);
  // Grundhelligkeit (Lloc) wird belichtet und bei HDR sanft komprimiert, Details (L / Lloc) bleiben
  // erhalten → Fenster laufen nicht aus, Schatten werden heller, ohne flau zu wirken
  float person = uHasMask > 0.5 ? mix(1.0, uPerson, smoothstep(0.2, 0.8, m.r)) : uPerson;
  float x = Lloc * clamp(uExpo * person, 0.3, 8.0);
  float shoulder = x < 0.75 ? x : 0.75 + 0.25 * (1.0 - exp(-(x - 0.75) / 0.25));
  float base = mix(shoulder, 0.95 * x / (x + 0.5), uHdr);
  // ganz dunkle Stellen nicht beliebig hochziehen (dort ist fast nur Rauschen)
  float ratio = base / max(Lloc, 1e-3);
  if (ratio > 4.0) base = Lloc * (4.0 + (ratio - 4.0) * 0.25);
  float Lo = base * pow(clamp(L / max(Lloc, 1e-3), 0.0, 8.0), 1.0 + 0.2 * uHdr);
  Lo = Lo < 0.8 ? Lo : 0.8 + 0.2 * (1.0 - exp(-(Lo - 0.8) / 0.2));
  c *= Lo / L;
  // stark aufgehellte Stellen: Farbe aus dem rauscharmen Analysebild nehmen (kein Farbrauschen,
  // keine grünlichen Flecken in dunklen Haaren) und etwas zurücknehmen, damit Haut nicht glüht
  float k = smoothstep(1.8, 5.0, Lo / L);
  if (k > 0.0) {
    vec3 a = textureLod(uA, uvA, 0.5).rgb * uGain;
    vec3 chroma = mix(c / max(Lo, 1e-4), a / max(lum(a), 1e-3), 0.75 * k);
    c = mix(vec3(1.0), chroma, 1.0 - 0.25 * k) * Lo;
  }
  float mx = max(c.r, max(c.g, c.b));
  if (mx > 1.0) c = mix(vec3(Lo), c, (1.0 - Lo) / max(mx - Lo, 1e-4));
  o = vec4(clamp(c, 0.0, 1.0), 1.0);
}`

  /** 7 Hintergrund weichzeichnen: nur Hintergrund-Pixel mitteln (Person färbt nicht ab) */
  const FS_BGD = `${HEAD}
uniform sampler2D uT, uMask; uniform vec2 uStep;
void main() {
  vec3 s = vec3(0.0); float w = 0.0;
  for (int i = 0; i < 4; i++) for (int j = 0; j < 4; j++) {
    vec2 uv = vUv + (vec2(float(i), float(j)) - 1.5) * uStep;
    float b = 1.0 - smoothstep(0.1, 0.4, texture(uMask, vec2(uv.x, 1.0 - uv.y)).r);
    s += texture(uT, uv).rgb * b; w += b;
  }
  o = vec4(s / 16.0, w / 16.0);
}`
  const FS_BLUR = `${HEAD}
uniform sampler2D uIn; uniform vec2 uDir;
void main() {
  vec4 s = texture(uIn, vUv) * 0.2;
  s += (texture(uIn, vUv + uDir) + texture(uIn, vUv - uDir)) * 0.17;
  s += (texture(uIn, vUv + uDir * 2.0) + texture(uIn, vUv - uDir * 2.0)) * 0.12;
  s += (texture(uIn, vUv + uDir * 3.0) + texture(uIn, vUv - uDir * 3.0)) * 0.07;
  s += (texture(uIn, vUv + uDir * 4.0) + texture(uIn, vUv - uDir * 4.0)) * 0.04;
  o = s;
}`

  /** 7–10 Ausgabe: Ausschnitt, Hochskalierung, Hintergrund, Filter */
  const FS_OUT = `${HEAD}
uniform sampler2D uT, uMask, uBq, uImg, uSR;
uniform vec2 uSize, uMaskTexel, uCenter; uniform float uZoom, uMirror, uFlip, uHasMask;
uniform int uBg; uniform vec3 uBgColor; uniform vec4 uImgFit;
uniform float uSRon, uB5; uniform vec2 uOrigin, uLR;
uniform float uContrast, uSat; uniform mat3 uMat;
float hr(ivec2 q) {
  q = clamp(q, ivec2(0), ivec2(uLR * 2.0) - 1);
  vec4 v = texelFetch(uSR, q >> 1, 0);
  int k = (1 - (q.y & 1)) * 2 + (q.x & 1);
  return dot(v, vec4(equal(ivec4(0, 1, 2, 3), ivec4(k))));
}
float srY(vec2 p) {
  vec2 u = (p - 0.5 - uOrigin) * 2.0 + 0.5;
  vec2 f = fract(u); ivec2 q = ivec2(floor(u));
  return mix(mix(hr(q), hr(q + ivec2(1, 0)), f.x), mix(hr(q + ivec2(0, 1)), hr(q + ivec2(1, 1)), f.x), f.y) + uB5;
}
float refine(vec2 uvS, vec3 c) {
  vec2 uvA = vec2(uvS.x, 1.0 - uvS.y);
  float acc = 0.0, ws = 0.0;
  for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) {
    vec2 d = vec2(float(i), float(j)) * uMaskTexel;
    float mv = texture(uMask, uvA + d).r;
    vec3 e = texture(uT, uvS + vec2(d.x, -d.y)).rgb - c;
    float w = exp(-dot(e, e) * 30.0) * ((i == 0 && j == 0) ? 2.0 : 1.0);
    acc += mv * w; ws += w;
  }
  return smoothstep(0.3, 0.7, acc / ws);
}
void main() {
  vec2 uvF = vUv;
  if (uMirror > 0.5) uvF.x = 1.0 - uvF.x;
  if (uFlip > 0.5) uvF = 1.0 - uvF;
  vec2 uvS = uCenter + (uvF - 0.5) / uZoom;
  vec3 c = texture(uT, uvS).rgb;
  if (uSRon > 0.5) c = clamp(c + (srY(uvS * uSize) - lum(c)), 0.0, 1.0);
  if (uBg > 0 && uHasMask > 0.5) {
    float m = refine(uvS, c);
    vec3 bg;
    if (uBg == 1) { vec4 b = texture(uBq, uvS); bg = b.a > 0.02 ? b.rgb / b.a : c; }
    else if (uBg == 2) bg = uBgColor;
    else bg = texture(uImg, vUv * uImgFit.xy + uImgFit.zw).rgb;
    float edge = m * (1.0 - m) * 4.0;
    c = mix(bg, c, m);
    if (uBg != 1) c = mix(c, bg, edge * 0.12);
  }
  c = (c - 0.5) * uContrast + 0.5;
  float l = lum(c);
  o = vec4(clamp(uMat * mix(vec3(l), c, uSat), 0.0, 1.0), 1.0);
}`

  /** 9 KI-Hochskalierung: FSRCNN-small ×2 (Gewichte vom KI-Helfer) als Shader-Kette */
  const srShaders = (w: SrWeights): { y: string; l1: string[]; l2: string[]; l3: string[]; l4: string } => {
    const W = (k: string, ...idx: number[]): number => {
      const { shape, data } = w[k]
      let off = 0
      for (let i = 0; i < idx.length; i++) off = off * shape[i] + idx[i]
      return data[off]
    }
    const f = (x: number): string => (Number.isInteger(x) ? `${x}.0` : String(x))
    const v4 = (a: number[]): string => `vec4(${a.map(f).join(', ')})`
    const prelu = 'max(a, 0.0) + al * min(a, 0.0)'
    const H = `${HEAD}uniform ivec2 uMax;\n`
    const y = `${HEAD}uniform sampler2D uT; uniform ivec2 uOrigin;
void main() { o = vec4(lum(texelFetch(uT, ivec2(gl_FragCoord.xy) + uOrigin, 0).rgb), 0.0, 0.0, 1.0); }`
    // Netz-Gewichte sind in Bild-Zeilen (oben → unten) angelegt, Texturen von unten nach oben → dy umdrehen
    const l1: string[] = []
    for (let g = 0; g < 8; g++) {
      let s = `${H}uniform sampler2D uY;
float y(int dx, int dy) { return texelFetch(uY, clamp(ivec2(gl_FragCoord.xy) + ivec2(dx, dy), ivec2(0), uMax), 0).r; }
void main() { vec4 a = ${v4([0, 1, 2, 3].map((q) => W('b1', g * 4 + q)))};\n`
      for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) s += `a += y(${j - 2}, ${2 - i}) * ${v4([0, 1, 2, 3].map((q) => W('f1', i, j, 0, g * 4 + q)))};\n`
      s += `vec4 al = ${v4([0, 1, 2, 3].map((q) => W('alpha1', g * 4 + q)))}; o = ${prelu}; }`
      l1.push(s)
    }
    const l2: string[] = []
    for (const outs of [[0, 1, 2, 3], [4]]) {
      let s = `${H}${[0, 1, 2, 3, 4, 5, 6, 7].map((k) => `uniform sampler2D uF${k};`).join(' ')}
void main() { ivec2 p = ivec2(gl_FragCoord.xy); vec4 a = vec4(0.0); vec4 al = vec4(0.0);\n`
      for (let k = 0; k < 8; k++) s += `vec4 t${k} = texelFetch(uF${k}, p, 0);\n`
      outs.forEach((co, n) => {
        const c = 'xyzw'[n]
        s += `a.${c} = ${f(W('b2', co))}${[0, 1, 2, 3, 4, 5, 6, 7].map((k) => ` + dot(t${k}, ${v4([0, 1, 2, 3].map((q) => W('f2', 0, 0, k * 4 + q, co)))})`).join('')};\n`
        s += `al.${c} = ${f(W('alpha2', co))};\n`
      })
      s += `o = ${prelu}; }`
      l2.push(s)
    }
    const l3: string[] = []
    for (const outs of [[0, 1, 2, 3], [4]]) {
      let s = `${H}uniform sampler2D uG0, uG1;
vec4 g0(int dx, int dy) { return texelFetch(uG0, clamp(ivec2(gl_FragCoord.xy) + ivec2(dx, dy), ivec2(0), uMax), 0); }
float g1(int dx, int dy) { return texelFetch(uG1, clamp(ivec2(gl_FragCoord.xy) + ivec2(dx, dy), ivec2(0), uMax), 0).r; }
void main() { vec4 a = vec4(0.0); vec4 al = vec4(0.0);\n`
      outs.forEach((co, n) => {
        const c = 'xyzw'[n]
        let e = f(W('b3', co))
        for (let i = 0; i < 3; i++)
          for (let j = 0; j < 3; j++) e += ` + dot(g0(${j - 1}, ${1 - i}), ${v4([0, 1, 2, 3].map((q) => W('f3', i, j, q, co)))}) + g1(${j - 1}, ${1 - i}) * ${f(W('f3', i, j, 4, co))}`
        s += `a.${c} = ${e};\nal.${c} = ${f(W('alpha3', co))};\n`
      })
      s += `o = ${prelu}; }`
      l3.push(s)
    }
    let l4 = `${H}uniform sampler2D uH0, uH1;
void main() { ivec2 p = ivec2(gl_FragCoord.xy); vec4 h = texelFetch(uH0, p, 0); float h4 = texelFetch(uH1, p, 0).r; vec4 r = vec4(0.0); vec4 a; vec4 al;\n`
    for (let g = 0; g < 8; g++) {
      const ch = [0, 1, 2, 3].map((q) => g * 4 + q)
      l4 += `a = ${v4(ch.map((k) => W('b4', k)))} + h.x * ${v4(ch.map((k) => W('f4', 0, 0, 0, k)))} + h.y * ${v4(ch.map((k) => W('f4', 0, 0, 1, k)))} + h.z * ${v4(ch.map((k) => W('f4', 0, 0, 2, k)))} + h.w * ${v4(ch.map((k) => W('f4', 0, 0, 3, k)))} + h4 * ${v4(ch.map((k) => W('f4', 0, 0, 4, k)))};\n`
      l4 += `al = ${v4(ch.map((k) => W('alpha4', k)))}; a = ${prelu};\n`
      for (let c = 0; c < 4; c++) l4 += `r.${'xyzw'[c]} += dot(a, ${v4(ch.map((k) => W('f5', 0, 0, k, c)))});\n`
    }
    l4 += 'o = r; }'
    return { y, l1, l2, l3, l4 }
  }

  type Prog = { p: WebGLProgram; u: Record<string, WebGLUniformLocation> }
  type Target = { fb: WebGLFramebuffer; tex: WebGLTexture; w: number; h: number }

  const enhanceTrack = (src: MediaStreamTrack): MediaStreamTrack => {
    const reader = new MSTP!({ track: src }).readable.getReader()
    const gen = new MSTG!({ kind: 'video' })
    const writer = gen.writable.getWriter()
    let canvas: OffscreenCanvas | null = null
    let gl: WebGL2RenderingContext | null = null
    let W = 0, H = 0, SW = 0, SH = 0, LRW = 0, LRH = 0
    let floatOk = false
    const P: Record<string, Prog> = {}
    let srcTex: WebGLTexture | null = null
    let maskTex: WebGLTexture | null = null
    let imgTex: WebGLTexture | null = null
    let D: Target[] = []
    let A: Target | null = null
    let T: Target | null = null
    let Bq: Target[] = []
    let rowCur: Target | null = null
    let rowAvg: Target[] = []
    const SR: Record<string, Target> = {}
    let srProgs: { y: Prog; l1: Prog[]; l2: Prog[]; l3: Prog[]; l4: Prog } | null = null
    let pbo: WebGLBuffer | null = null
    let fence: WebGLSync | null = null
    let small = new Uint8Array(0)
    let mask: Uint8Array | null = null
    let maskNew = false
    let maskAt = -10
    let faces: number[] = []
    let faceAt = -10
    let inFlight = 0
    let imgId = ''
    let imgFit = [1, 1, 0, 0]
    let cur = 0
    let hasPrev = false
    let rowFlip = 0
    let rowInit = false
    let now = 0
    const ROWS = 48
    const hist = new Uint32Array(64)
    // geglättete Automatik- und Framing-Werte
    const st = { black: 0, white: 1, wb: [1, 1, 1], expo: 1, person: 1, key: 0.4, raw: 0.3, sigma: 0.012, cx: 0.5, cy: 0.5, z: 1, tcx: 0.5, tcy: 0.5, tz: 1, faceSeen: -10, last: -1, statAt: -1 }

    const compile = (fs: string): Prog => {
      const g = gl!
      const sh = (type: number, code: string): WebGLShader => {
        const s = g.createShader(type)!
        g.shaderSource(s, code)
        g.compileShader(s)
        if (!g.getShaderParameter(s, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(s) ?? 'Shader')
        return s
      }
      const p = g.createProgram()!
      g.attachShader(p, sh(g.VERTEX_SHADER, VS))
      g.attachShader(p, sh(g.FRAGMENT_SHADER, fs))
      g.bindAttribLocation(p, 0, 'aPos')
      g.linkProgram(p)
      if (!g.getProgramParameter(p, g.LINK_STATUS)) throw new Error(g.getProgramInfoLog(p) ?? 'Programm')
      const u: Record<string, WebGLUniformLocation> = {}
      const n = g.getProgramParameter(p, g.ACTIVE_UNIFORMS) as number
      for (let i = 0; i < n; i++) {
        const info = g.getActiveUniform(p, i)
        if (!info) continue
        const name = info.name.replace(/\[0\]$/, '')
        const loc = g.getUniformLocation(p, name)
        if (loc) u[name] = loc
      }
      return { p, u }
    }

    const texture = (w: number, h: number, kind: 'rgba8' | 'half' | 'mip', filter: number): WebGLTexture => {
      const g = gl!
      const t = g.createTexture()!
      g.bindTexture(g.TEXTURE_2D, t)
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE)
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE)
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, filter)
      if (kind === 'mip') {
        const levels = Math.floor(Math.log2(Math.max(w, h))) + 1
        g.texStorage2D(g.TEXTURE_2D, levels, g.RGBA8, w, h)
        g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR_MIPMAP_LINEAR)
      } else {
        g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, filter)
        if (w > 0 && h > 0) {
          if (kind === 'half') g.texStorage2D(g.TEXTURE_2D, 1, g.RGBA16F, w, h)
          else g.texStorage2D(g.TEXTURE_2D, 1, g.RGBA8, w, h)
        }
      }
      return t
    }
    const target = (w: number, h: number, kind: 'rgba8' | 'half' | 'mip' = 'rgba8', filter: number = WebGL2RenderingContext.LINEAR): Target => {
      const g = gl!
      const tex = texture(w, h, kind, filter)
      const fb = g.createFramebuffer()!
      g.bindFramebuffer(g.FRAMEBUFFER, fb)
      g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, tex, 0)
      return { fb, tex, w, h }
    }

    const setup = (w: number, h: number): void => {
      if (gl) gl.getExtension('WEBGL_lose_context')?.loseContext()
      canvas = new OffscreenCanvas(w, h)
      gl = canvas.getContext('webgl2', { premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: false, alpha: false, depth: false }) as WebGL2RenderingContext | null
      if (!gl) throw new Error('WebGL2 nicht verfügbar')
      const g = gl
      floatOk = !!g.getExtension('EXT_color_buffer_float')
      W = w
      H = h
      SW = 256
      SH = Math.max(16, Math.min(512, Math.round((256 * h) / w / 2) * 2))
      for (const k of Object.keys(P)) delete P[k]
      Object.assign(P, { row: compile(FS_ROW), ema: compile(FS_EMA), den: compile(FS_DEN), ana: compile(FS_ANA), main: compile(FS_MAIN), bgd: compile(FS_BGD), blur: compile(FS_BLUR), out: compile(FS_OUT) })
      const buf = g.createBuffer()
      g.bindBuffer(g.ARRAY_BUFFER, buf)
      g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW)
      g.enableVertexAttribArray(0)
      g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0)
      srcTex = texture(0, 0, 'rgba8', g.LINEAR)
      maskTex = texture(0, 0, 'rgba8', g.LINEAR)
      imgTex = texture(0, 0, 'rgba8', g.LINEAR)
      imgId = ''
      D = [target(w, h), target(w, h)]
      A = target(SW, SH, 'mip')
      T = target(w, h)
      const qw = Math.max(8, Math.round(w / 8)), qh = Math.max(8, Math.round(h / 8))
      Bq = [target(qw, qh), target(qw, qh)]
      const rk = floatOk ? 'half' : 'rgba8'
      rowCur = target(1, ROWS, rk)
      rowAvg = [target(1, ROWS, rk), target(1, ROWS, rk)]
      for (const k of Object.keys(SR)) delete SR[k]
      srProgs = null
      LRW = Math.ceil(w / 1.2)
      LRH = Math.ceil(h / 1.2)
      pbo = g.createBuffer()
      g.bindBuffer(g.PIXEL_PACK_BUFFER, pbo)
      g.bufferData(g.PIXEL_PACK_BUFFER, SW * SH * 4, g.STREAM_READ)
      g.bindBuffer(g.PIXEL_PACK_BUFFER, null)
      small = new Uint8Array(SW * SH * 4)
      fence = null
      mask = null
      maskAt = -10
      hasPrev = false
      rowInit = false
    }

    /** Hochskalierungs-Netz vorbereiten (einmal, sobald die Gewichte da sind) */
    const setupSR = (): boolean => {
      if (srProgs) return true
      if (!vision.sr || !floatOk || !gl) return false
      try {
        const s = srShaders(vision.sr)
        srProgs = { y: compile(s.y), l1: s.l1.map(compile), l2: s.l2.map(compile), l3: s.l3.map(compile), l4: compile(s.l4) }
        SR.y = target(LRW, LRH, 'half', gl.NEAREST)
        for (let k = 0; k < 8; k++) SR[`f${k}`] = target(LRW, LRH, 'half', gl.NEAREST)
        for (const k of ['g0', 'g1', 'h0', 'h1', 'ph']) SR[k] = target(LRW, LRH, 'half', gl.NEAREST)
        return true
      } catch (err) {
        console.warn('[Bärchen] KI-Hochskalierung nicht möglich:', err)
        vision.sr = null
        return false
      }
    }

    // ---- Zeichnen
    const use = (pr: Prog, to: Target | null, w: number, h: number): WebGL2RenderingContext => {
      const g = gl!
      g.useProgram(pr.p)
      g.bindFramebuffer(g.FRAMEBUFFER, to ? to.fb : null)
      g.viewport(0, 0, w, h)
      return g
    }
    const bind = (pr: Prog, name: string, unit: number, tex: WebGLTexture | null): void => {
      const g = gl!
      g.activeTexture(g.TEXTURE0 + unit)
      g.bindTexture(g.TEXTURE_2D, tex)
      const l = pr.u[name]
      if (l) g.uniform1i(l, unit)
    }
    const draw = (): void => gl!.drawArrays(gl!.TRIANGLES, 0, 3)
    const f1 = (pr: Prog, n: string, v: number): void => {
      const l = pr.u[n]
      if (l) gl!.uniform1f(l, v)
    }
    const f2 = (pr: Prog, n: string, a: number, b: number): void => {
      const l = pr.u[n]
      if (l) gl!.uniform2f(l, a, b)
    }

    // ---- Auswertung des Analysebilds (Belichtung, Weißabgleich, Gesicht) → Zielwerte, weich nachgeführt
    const stats = (cam: MediaFx['camera'], dt: number): void => {
      const d = small
      const n = SW * SH
      hist.fill(0)
      let r = 0, g = 0, b = 0, wsum = 0, raw = 0
      const m = mask && now - maskAt < 1.5 ? mask : null
      for (let i = 0, j = 0; i < n; i++, j += 4) {
        const l = (0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2]) / 255
        raw += l
        hist[Math.min(63, (l * 64) | 0)]++
        // Weißabgleich nur an fast neutralen Stellen des Hintergrunds messen (weiße Wand, graue Möbel) –
        // Haut und bunte Flächen würden ihn sonst verfälschen
        const mx = Math.max(d[j], d[j + 1], d[j + 2]), mn = Math.min(d[j], d[j + 1], d[j + 2])
        const neutral = mx > 25 && mx < 250 && mx - mn < mx * 0.35 ? 1 : 0.05
        const w = (m ? 1 - (m[j] / 255) * 0.95 : 1) * neutral
        r += d[j] * w
        g += d[j + 1] * w
        b += d[j + 2] * w
        wsum += w
      }
      raw /= n
      const pct = (p: number): number => {
        let acc = 0
        for (let i = 0; i < 64; i++) if ((acc += hist[i]) >= p * n) return (i + 0.5) / 64
        return 1
      }
      const black = cam.auto ? Math.min(pct(0.01) * 0.85, 0.12) : 0
      const white = cam.auto ? Math.max(0.5, Math.min(1, pct(0.995) * 1.03)) : 1
      const avg = (r + g + b) / 3
      // sanft korrigieren: Lichtstimmung soll erhalten bleiben, nur grobe Farbstiche weg
      const wb = cam.auto && wsum > n * 0.02 ? [r, g, b].map((c) => Math.max(0.9, Math.min(1.1, 1 + (avg / Math.max(1, c) - 1) * 0.4))) : [1, 1, 1]
      // logarithmisches Mittel der normierten Helligkeit = „Schlüssel“ der Szene
      let logSum = 0
      const span = Math.max(white - black, 0.05)
      for (let i = 0; i < 64; i++) if (hist[i]) logSum += hist[i] * Math.log(Math.max(0, Math.min(1, ((i + 0.5) / 64 - black) / span)) + 0.01)
      const key = Math.max(0.02, Math.exp(logSum / n) - 0.01)
      // nur teilweise ausgleichen: helle Szenen bleiben fast wie sie sind, dunkle werden kräftig aufgehellt
      let expo = cam.auto ? Math.max(0.7, Math.min(5, Math.pow(0.36 / key, key > 0.2 ? 0.6 : 0.85))) : 1
      expo *= Math.pow(2, cam.brightness * 1.2)
      // Gesicht: eigenes Belichtungsziel (Gegenlicht!)
      let person = 1
      const face = faces.length >= 5 && faces[4] > 0.6 && now - faceAt < 1 ? faces : null
      if (cam.faceLight && face) {
        const x0 = Math.max(0, Math.floor((face[0] + face[2] * 0.25) * SW)), x1 = Math.min(SW, Math.ceil((face[0] + face[2] * 0.75) * SW))
        const y0 = Math.max(0, Math.floor((face[1] + face[3] * 0.3) * SH)), y1 = Math.min(SH, Math.ceil((face[1] + face[3] * 0.8) * SH))
        let fs = 0, fc = 0
        for (let y = y0; y < y1; y++)
          for (let x = x0; x < x1; x++) {
            const j = (y * SW + x) * 4
            fs += (0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2]) / 255
            fc++
          }
        if (fc > 4) {
          const fl = Math.max(0.02, (fs / fc - black) / span)
          person = Math.max(0.8, Math.min(2.2, Math.pow(0.42 / Math.max(0.02, fl * expo), 0.8)))
        }
      }
      const k = 1 - Math.exp(-dt / 0.35)
      st.black += (black - st.black) * k
      st.white += (white - st.white) * k
      for (let i = 0; i < 3; i++) st.wb[i] += (wb[i] - st.wb[i]) * k
      st.key += (key - st.key) * k
      st.expo += (expo - st.expo) * k
      st.person += (person - st.person) * k
      st.raw = raw
      // Rauschen schätzen: dunkle Bilder rauschen stärker (die Kamera verstärkt intern)
      st.sigma = 0.006 + 0.022 * Math.max(0, Math.min(1, (0.28 - raw) / 0.25))
      camStats.luma = raw
      camStats.gain = st.expo * st.person
    }

    const onResult = (r: VisionResult | null): void => {
      inFlight = 0
      if (!r) return
      vision.warm = true
      camStats.results++
      camStats.ms = r.ms
      faces = r.faces
      faceAt = now
      camStats.faces = Math.floor(r.faces.length / 17)
      if (r.mask && r.w === SW && r.h === SH) {
        const nm = new Uint8Array(r.mask)
        if (!mask || mask.length !== nm.length || now - maskAt > 1) mask = nm
        else for (let i = 0; i < nm.length; i++) mask[i] = (mask[i] * 3 + nm[i] * 7) / 10
        let p = 0
        for (let i = 0; i < mask.length; i += 16) p += mask[i]
        camStats.person = p / (mask.length / 16) / 255
        maskNew = true
        maskAt = now
      }
    }

    /** Auto-Framing: Ausschnitt folgt dem Gesicht – mit Totzone und weicher Feder, damit nichts wackelt */
    const framing = (cam: MediaFx['camera'], dt: number): void => {
      const zoom = Math.max(1, Math.min(2.5, cam.zoom || 1))
      if (cam.framing) {
        const face = faces.length >= 5 && faces[4] > 0.6 && now - faceAt < 1 ? faces : null
        if (face) {
          const fx = face[0] + face[2] / 2, fy = face[1] + face[3] / 2
          const tz = Math.max(1, Math.min(2.5, zoom * Math.max(1, Math.min(2.2, 0.3 / Math.max(face[3], 0.05)))))
          const tcx = fx, tcy = fy + 0.08 / tz
          if (Math.abs(tcx - st.tcx) > 0.045 / st.tz || Math.abs(tcy - st.tcy) > 0.06 / st.tz) {
            st.tcx = tcx
            st.tcy = tcy
          }
          if (Math.abs(tz - st.tz) / st.tz > 0.1) st.tz = tz
          st.faceSeen = now
        } else if (now - st.faceSeen > 2.5) {
          st.tcx = 0.5
          st.tcy = 0.5
          st.tz = zoom
        }
      } else {
        st.tcx = 0.5
        st.tcy = 0.5
        st.tz = zoom
      }
      const k = 1 - Math.exp(-dt / 0.45)
      st.z += (st.tz - st.z) * k
      st.cx += (st.tcx - st.cx) * k
      st.cy += (st.tcy - st.cy) * k
      const half = 0.5 / st.z
      st.cx = Math.max(half, Math.min(1 - half, st.cx))
      st.cy = Math.max(half, Math.min(1 - half, st.cy))
    }

    const process = (frame: VideoFrame, cam: MediaFx['camera']): VideoFrame => {
      const w = frame.displayWidth
      const h = frame.displayHeight
      if (!gl || W !== w || H !== h) setup(w, h)
      const g = gl!
      now = frame.timestamp / 1e6
      camStats.frames++
      const dt = st.last < 0 ? 1 / 30 : Math.max(0.001, Math.min(0.25, now - st.last))
      st.last = now
      const p = CAM_PRESETS[cam.filter] ?? CAM_PRESETS.none
      const soft = Math.max(cam.soft, p.soft)
      const wantSeg = cam.background !== 'none' || cam.faceLight || soft > 0
      const wantFace = cam.faceLight || cam.framing || soft > 0
      if (wantSeg || wantFace) wantVision()

      g.activeTexture(g.TEXTURE0)
      g.bindTexture(g.TEXTURE_2D, srcTex)
      g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, frame)

      // 1 Flimmerschutz
      if (cam.flicker) {
        let pr = P.row
        use(pr, rowCur, 1, ROWS)
        bind(pr, 'uSrc', 0, srcTex)
        f1(pr, 'uRows', ROWS)
        draw()
        pr = P.ema
        use(pr, rowAvg[rowFlip], 1, ROWS)
        bind(pr, 'uPrev', 0, rowAvg[1 - rowFlip].tex)
        bind(pr, 'uCur', 1, rowCur!.tex)
        f1(pr, 'uK', rowInit ? 0.3 : 1)
        draw()
        rowInit = true
      }

      // 2 Entrauschen – stärker, wenn das Bild dunkel ist und kräftig aufgehellt wird
      // je stärker aufgehellt wird, desto sichtbarer das Rauschen → automatisch kräftiger glätten
      const boost = Math.max(1, Math.min(6, st.expo * st.person))
      const noisy = Math.min(1, (st.sigma - 0.006) / 0.022)
      const strength = Math.min(1, cam.denoise * (0.55 + 0.22 * (boost - 1) + 0.3 * noisy))
      const spatial = strength
      const temporal = Math.min(0.9, strength * 0.95)
      let pr = P.den
      use(pr, D[cur], W, H)
      bind(pr, 'uSrc', 0, srcTex)
      bind(pr, 'uPrev', 1, D[1 - cur].tex)
      bind(pr, 'uRowCur', 2, rowCur!.tex)
      bind(pr, 'uRowAvg', 3, rowAvg[rowFlip].tex)
      f2(pr, 'uTexel', 1 / W, 1 / H)
      f1(pr, 'uFlicker', cam.flicker && rowInit ? 1 : 0)
      f1(pr, 'uSpatial', spatial)
      f1(pr, 'uTemporal', temporal)
      f1(pr, 'uSigma', st.sigma)
      f1(pr, 'uRadius', Math.min(2.2, 1 + 0.3 * (boost - 1)))
      f1(pr, 'uHasPrev', hasPrev ? 1 : 0)
      draw()
      if (cam.flicker) rowFlip = 1 - rowFlip

      // 3 Analysebild
      pr = P.ana
      use(pr, A, SW, SH)
      bind(pr, 'uD', 0, D[cur].tex)
      f2(pr, 'uStep', 1 / SW / 4, 1 / SH / 4)
      draw()
      g.bindTexture(g.TEXTURE_2D, A!.tex)
      g.generateMipmap(g.TEXTURE_2D)

      // 4 Messwerte vom letzten Bild abholen (ohne auf die Grafikkarte zu warten) → Automatik + KI
      if (fence && g.clientWaitSync(fence, 0, 0) !== g.TIMEOUT_EXPIRED) {
        g.deleteSync(fence)
        fence = null
        g.bindBuffer(g.PIXEL_PACK_BUFFER, pbo)
        g.getBufferSubData(g.PIXEL_PACK_BUFFER, 0, small)
        g.bindBuffer(g.PIXEL_PACK_BUFFER, null)
        camStats.reads++
        stats(cam, st.statAt < 0 ? 1 / 30 : Math.max(0.001, Math.min(0.5, now - st.statAt)))
        st.statAt = now
        if ((wantSeg || wantFace) && vision.port && vision.ready && (!inFlight || now - inFlight > (vision.warm ? 3 : 15))) {
          if (inFlight) dropVision() // Helfer hängt → neu verbinden
          else {
            const id = ++vision.seq
            const buf = small.slice().buffer
            inFlight = now || 0.001
            vision.pending.set(id, { at: now, cb: onResult })
            vision.port.postMessage({ t: 'frame', id, w: SW, h: SH, buf, seg: wantSeg, face: wantFace }, [buf])
            camStats.sent++
          }
        }
      }
      if (!fence) {
        g.bindFramebuffer(g.READ_FRAMEBUFFER, A!.fb)
        g.bindBuffer(g.PIXEL_PACK_BUFFER, pbo)
        g.readPixels(0, 0, SW, SH, g.RGBA, g.UNSIGNED_BYTE, 0)
        g.bindBuffer(g.PIXEL_PACK_BUFFER, null)
        fence = g.fenceSync(g.SYNC_GPU_COMMANDS_COMPLETE, 0)
      }
      if (maskNew && mask) {
        g.activeTexture(g.TEXTURE0)
        g.bindTexture(g.TEXTURE_2D, maskTex)
        g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, SW, SH, 0, g.RGBA, g.UNSIGNED_BYTE, mask)
        maskNew = false
      }
      const hasMask = wantSeg && !!mask && now - maskAt < 1.5
      const face = faces.length >= 17 && faces[4] > 0.6 && now - faceAt < 1 ? faces : null

      // 5+6 Licht, Haut, Schärfe
      pr = P.main
      use(pr, T, W, H)
      bind(pr, 'uD', 0, D[cur].tex)
      bind(pr, 'uA', 1, A!.tex)
      bind(pr, 'uMask', 2, maskTex)
      f2(pr, 'uTexel', 1 / W, 1 / H)
      f1(pr, 'uScale', H / 720)
      f1(pr, 'uHasMask', hasMask ? 1 : 0)
      f1(pr, 'uBlack', st.black)
      f1(pr, 'uWhite', st.white)
      const warm = cam.warmth * 0.12
      g.uniform3f(pr.u.uGain, st.wb[0] * (1 + warm), st.wb[1], st.wb[2] * (1 - warm))
      f1(pr, 'uExpo', st.expo)
      // ohne Personen-Maske das Gesichtslicht nur halb aufs ganze Bild geben
      f1(pr, 'uPerson', hasMask ? st.person : Math.sqrt(st.person))
      f1(pr, 'uHdr', cam.hdr)
      f1(pr, 'uSoft', soft)
      f1(pr, 'uSharpen', cam.sharpen * (1 - soft * 0.5))
      if (face && soft > 0) {
        const fw = (face[2] * W) / H
        g.uniform4f(pr.u.uEyes, face[5], 1 - face[6], face[7], 1 - face[8])
        g.uniform3f(pr.u.uMouth, face[11], 1 - face[12], 0.26 * fw)
        f1(pr, 'uEyeR', 0.17 * fw)
      } else f1(pr, 'uEyeR', 0)
      draw()

      // 7 Hintergrund
      let bgMode = 0
      if (hasMask && cam.background === 'blur') {
        bgMode = 1
        pr = P.bgd
        use(pr, Bq[0], Bq[0].w, Bq[0].h)
        bind(pr, 'uT', 0, T!.tex)
        bind(pr, 'uMask', 1, maskTex)
        f2(pr, 'uStep', 1 / Bq[0].w / 4, 1 / Bq[0].h / 4)
        draw()
        const step = 0.5 + 1.1 * cam.bgBlur
        pr = P.blur
        for (let it = 0; it < 3; it++) {
          use(pr, Bq[1], Bq[1].w, Bq[1].h)
          bind(pr, 'uIn', 0, Bq[0].tex)
          f2(pr, 'uDir', step / Bq[0].w, 0)
          draw()
          use(pr, Bq[0], Bq[0].w, Bq[0].h)
          bind(pr, 'uIn', 0, Bq[1].tex)
          f2(pr, 'uDir', 0, step / Bq[0].h)
          draw()
        }
      } else if (hasMask && cam.background === 'color') bgMode = 2
      else if (hasMask && cam.background === 'image' && cam.bgImage) {
        const b = vision.bg.get(cam.bgImage)
        if (!b && vision.port) {
          vision.bg.set(cam.bgImage, 'loading')
          vision.port.postMessage({ t: 'bg', id: cam.bgImage })
        }
        if (b && typeof b !== 'string') {
          if (imgId !== cam.bgImage) {
            g.activeTexture(g.TEXTURE0)
            g.bindTexture(g.TEXTURE_2D, imgTex)
            g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, b)
            imgId = cam.bgImage
            const ia = b.width / b.height, oa = W / H
            imgFit = ia > oa ? [oa / ia, 1, (1 - oa / ia) / 2, 0] : [1, ia / oa, 0, (1 - ia / oa) / 2]
          }
          bgMode = 3
        } else bgMode = 2
      }

      // 8 Bildausschnitt
      framing(cam, dt)

      // 9 KI-Hochskalierung, sobald hineingezoomt wird
      const srOn = cam.superRes && st.z >= 1.2 && setupSR()
      camStats.superRes = srOn
      let cw = 0, ch = 0, ox = 0, oy = 0
      if (srOn && srProgs) {
        cw = Math.min(LRW, Math.round(W / st.z) + 2)
        ch = Math.min(LRH, Math.round(H / st.z) + 2)
        ox = Math.max(0, Math.min(W - cw, Math.round(st.cx * W - cw / 2)))
        oy = Math.max(0, Math.min(H - ch, Math.round((1 - st.cy) * H - ch / 2)))
        const sp = srProgs
        let q = sp.y
        use(q, SR.y, cw, ch)
        bind(q, 'uT', 0, T!.tex)
        g.uniform2i(q.u.uOrigin, ox, oy)
        draw()
        for (let k = 0; k < 8; k++) {
          q = sp.l1[k]
          use(q, SR[`f${k}`], cw, ch)
          bind(q, 'uY', 0, SR.y.tex)
          g.uniform2i(q.u.uMax, cw - 1, ch - 1)
          draw()
        }
        for (let k = 0; k < 2; k++) {
          q = sp.l2[k]
          use(q, SR[`g${k}`], cw, ch)
          for (let t = 0; t < 8; t++) bind(q, `uF${t}`, t, SR[`f${t}`].tex)
          draw()
        }
        for (let k = 0; k < 2; k++) {
          q = sp.l3[k]
          use(q, SR[`h${k}`], cw, ch)
          bind(q, 'uG0', 0, SR.g0.tex)
          bind(q, 'uG1', 1, SR.g1.tex)
          g.uniform2i(q.u.uMax, cw - 1, ch - 1)
          draw()
        }
        q = sp.l4
        use(q, SR.ph, cw, ch)
        bind(q, 'uH0', 0, SR.h0.tex)
        bind(q, 'uH1', 1, SR.h1.tex)
        draw()
      }

      // 10 Ausgabe
      pr = P.out
      use(pr, null, W, H)
      bind(pr, 'uT', 0, T!.tex)
      bind(pr, 'uMask', 1, maskTex)
      bind(pr, 'uBq', 2, Bq[0].tex)
      bind(pr, 'uImg', 3, imgTex)
      bind(pr, 'uSR', 4, srOn ? SR.ph.tex : null)
      f2(pr, 'uSize', W, H)
      f2(pr, 'uMaskTexel', 1 / SW, 1 / SH)
      f2(pr, 'uCenter', st.cx, 1 - st.cy)
      f1(pr, 'uZoom', st.z)
      f1(pr, 'uMirror', cam.mirror ? 1 : 0)
      f1(pr, 'uFlip', cam.flip ? 1 : 0)
      f1(pr, 'uHasMask', hasMask ? 1 : 0)
      g.uniform1i(pr.u.uBg, bgMode)
      const hex = /^#([0-9a-f]{6})$/i.exec(cam.bgColor || '')?.[1] ?? '2b2f3a'
      const pv = parseInt(hex, 16)
      g.uniform3f(pr.u.uBgColor, ((pv >> 16) & 255) / 255, ((pv >> 8) & 255) / 255, (pv & 255) / 255)
      g.uniform4f(pr.u.uImgFit, imgFit[0], imgFit[1], imgFit[2], imgFit[3])
      f1(pr, 'uSRon', srOn ? 1 : 0)
      f1(pr, 'uB5', vision.sr?.b5?.data[0] ?? 0)
      f2(pr, 'uOrigin', ox, oy)
      f2(pr, 'uLR', cw, ch)
      f1(pr, 'uContrast', cam.contrast * p.con)
      f1(pr, 'uSat', cam.saturation * p.sat)
      g.uniformMatrix3fv(pr.u.uMat, true, p.m)
      draw()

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
      // letzte Kamera der Seite aus → Verbindung zum KI-Helfer freigeben
      if (camStats.active === 0 && vision.port) {
        try {
          vision.port.postMessage({ t: 'bye' })
        } catch {
          /* egal */
        }
        dropVision()
      }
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
    /** Beliebigen Videostream durch die Kamera-Verbesserung schicken (z. B. zum Testen ohne Kamera) */
    enhance(stream: MediaStream): MediaStream {
      return enhanceStream(stream)
    },
    /** Kamera-Verbesserung: laufende Kameras, Helligkeit, Verstärkung, KI-Status */
    cameraStats(): typeof camStats & { supported: boolean } {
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
