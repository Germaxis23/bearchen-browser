import { FaceDetector, ImageSegmenter } from '@mediapipe/tasks-vision'

type WasmFileset = Parameters<typeof ImageSegmenter.createFromOptions>[0]

/**
 * KI-Bildhelfer (läuft im unsichtbaren Fenster, siehe electron/vision.ts).
 *
 * Jede Seite mit verbesserter Kamera hat einen eigenen MessagePort hierher. Sie schickt ein
 * kleines Vorschaubild (z. B. 256×144 RGBA) und bekommt zurück:
 * - Maske (RGBA, gleiche Größe): R = Person, G = Haut (Gesicht + Körper), B = Gesichtshaut, A = Haare
 * - Gesichter: Rahmen + Punkte (Augen, Nase, Mund, Ohren), alles relativ 0…1
 * Modelle: MediaPipe Selfie-Multiclass (Segmentierung) und BlazeFace (Gesichter), Apache-2.0,
 * lokal im Programmordner. Rechnet auf der Grafikkarte, sonst auf dem Prozessor.
 */

interface HostApi {
  asset(name: string): Promise<Uint8Array>
  background(id: string): Promise<Uint8Array | null>
  clients(n: number): void
}
const api = (window as unknown as { visionHost: HostApi }).visionHost

type FrameMsg = { t: 'frame'; id: number; w: number; h: number; buf: ArrayBuffer; seg: boolean; face: boolean }
type InMsg = FrameMsg | { t: 'bg'; id: string } | { t: 'sr' } | { t: 'bye' }

let lastTs = 0
const nextTs = (): number => (lastTs = Math.max(lastTs + 1, Math.round(performance.now())))

const blobUrl = async (name: string, type: string): Promise<string> => URL.createObjectURL(new Blob([(await api.asset(name)).slice()], { type }))

const engine = (async () => {
  const fileset: WasmFileset = { wasmLoaderPath: await blobUrl('wasm-js', 'text/javascript'), wasmBinaryPath: await blobUrl('wasm-bin', 'application/wasm') }
  const segModel = await api.asset('segmenter')
  const faceModel = await api.asset('face')
  const make = async (delegate: 'GPU' | 'CPU') => {
    const seg = await ImageSegmenter.createFromOptions(fileset, {
      baseOptions: { modelAssetBuffer: segModel, delegate },
      runningMode: 'VIDEO',
      outputCategoryMask: false,
      outputConfidenceMasks: true
    })
    const face = await FaceDetector.createFromOptions(fileset, {
      baseOptions: { modelAssetBuffer: faceModel, delegate },
      runningMode: 'VIDEO',
      minDetectionConfidence: 0.55
    })
    return { seg, face, gpu: delegate === 'GPU' }
  }
  let e: Awaited<ReturnType<typeof make>>
  try {
    e = await make('GPU')
  } catch (err) {
    console.warn('[Bärchen KI] GPU nicht nutzbar, rechne auf dem Prozessor:', err)
    e = await make('CPU')
  }
  // Aufwärmen: der erste Durchlauf übersetzt alle Grafik-Programme und dauert Sekunden –
  // lieber jetzt als mitten im Videoanruf
  const dummy = new ImageData(256, 144)
  e.seg.segmentForVideo(dummy, nextTs(), () => undefined)
  e.face.detectForVideo(dummy, nextTs())
  return e
})()

/**
 * Nur Bereiche behalten, die mit dir zusammenhängen: Die KI erkennt auch herumliegende Kleidung
 * als „Person“. Ausgehend von Haut und Haaren werden alle verbundenen Personen-Pixel gesammelt;
 * alles andere zählt zum Hintergrund. Weiche Kante über einen kleinen Rand.
 */
const ccKeep = new Float32Array(512 * 512)
const ccDist = new Uint16Array(512 * 512)
const ccQueue = new Int32Array(512 * 512)
function connected(bg: Float32Array, hair: Float32Array, body: Float32Array, face: Float32Array, w: number, h: number): Float32Array {
  const n = w * h
  const keep = ccKeep.subarray(0, n)
  const dist = ccDist.subarray(0, n)
  keep.fill(0)
  dist.fill(65535)
  // Kleidung reicht höchstens so weit von Haut/Haaren weg (≈ 20 % der Bildbreite)
  const reach = Math.round(w * 0.2)
  let head = 0, tail = 0
  const skin = (i: number): boolean => face[i] > 0.5 || body[i] > 0.5 || hair[i] > 0.5
  // Startpunkte: Gesicht und Haare (hautfarbene Kleidung/Decken irgendwo im Raum zählen nicht);
  // nur wenn beides fehlt (z. B. nur Arme im Bild), von Körperhaut aus
  const seed = (strong: boolean): void => {
    for (let i = 0; i < n; i++)
      if (bg[i] < 0.5 && (strong ? face[i] > 0.5 || hair[i] > 0.5 : body[i] > 0.5)) {
        keep[i] = 1
        dist[i] = 0
        ccQueue[tail++] = i
      }
  }
  seed(true)
  if (!tail) seed(false)
  if (!tail) {
    keep.fill(1) // keine Haut sichtbar (z. B. von hinten) → nichts wegfiltern
    return keep
  }
  const visit = (k: number, d: number): void => {
    if (keep[k] || bg[k] >= 0.6) return
    const nd = skin(k) ? 0 : d + 1
    if (nd > reach) return
    keep[k] = 1
    dist[k] = nd
    ccQueue[tail++] = k
  }
  while (head < tail) {
    const i = ccQueue[head++]
    const x = i % w
    const d = dist[i]
    if (x > 0) visit(i - 1, d)
    if (x < w - 1) visit(i + 1, d)
    if (i >= w) visit(i - w, d)
    if (i + w < n) visit(i + w, d)
  }
  // weicher Übergang: Nachbarn von behaltenen Pixeln halb behalten (Kante bleibt fließend)
  for (let i = 0; i < n; i++)
    if (!keep[i]) {
      const x = i % w
      if ((x > 0 && keep[i - 1] === 1) || (x < w - 1 && keep[i + 1] === 1) || (i >= w && keep[i - w] === 1) || (i + w < n && keep[i + w] === 1)) keep[i] = 0.5
    }
  return keep
}

/** Ein Bild auswerten → Masken + Gesichter */
async function analyse(m: FrameMsg): Promise<{ mask: ArrayBuffer | null; faces: number[]; ms: number }> {
  const e = await engine
  const t0 = performance.now()
  const img = new ImageData(new Uint8ClampedArray(m.buf), m.w, m.h)
  let mask: ArrayBuffer | null = null
  if (m.seg) {
    const ts = nextTs()
    e.seg.segmentForVideo(img, ts, (res) => {
      const cm = res.confidenceMasks
      if (!cm || cm.length < 6) return
      const [, hair, body, face] = cm.map((x) => x.getAsFloat32Array())
      const bg = cm[0].getAsFloat32Array()
      const n = m.w * m.h
      const keep = connected(bg, hair, body, face, m.w, m.h)
      const out = new Uint8Array(n * 4)
      for (let i = 0, j = 0; i < n; i++, j += 4) {
        out[j] = Math.round((1 - bg[i]) * keep[i] * 255)
        out[j + 1] = Math.round(Math.min(1, body[i] + face[i]) * 255)
        out[j + 2] = Math.round(face[i] * 255)
        out[j + 3] = Math.round(hair[i] * 255)
      }
      mask = out.buffer
    })
  }
  const faces: number[] = []
  if (m.face) {
    const r = e.face.detectForVideo(img, nextTs())
    for (const d of r.detections.slice(0, 4)) {
      const b = d.boundingBox
      if (!b) continue
      faces.push(b.originX / m.w, b.originY / m.h, b.width / m.w, b.height / m.h, d.categories[0]?.score ?? 0)
      // 6 Punkte: rechtes Auge, linkes Auge, Nase, Mund, rechtes Ohr, linkes Ohr
      for (let k = 0; k < 6; k++) faces.push(d.keypoints[k]?.x ?? 0, d.keypoints[k]?.y ?? 0)
    }
  }
  return { mask, faces, ms: performance.now() - t0 }
}

// ------------------------------------------------------------------ Verbindungen
const clients = new Set<MessagePort>()
const report = (): void => api.clients(clients.size)

function serve(port: MessagePort): void {
  clients.add(port)
  report()
  let busy = Promise.resolve()
  const drop = (): void => {
    if (!clients.delete(port)) return
    try {
      port.close()
    } catch {
      /* egal */
    }
    report()
  }
  port.addEventListener('close', drop)
  port.onmessage = (ev: MessageEvent<InMsg>) => {
    const m = ev.data
    if (!m || typeof m !== 'object') return
    if (m.t === 'bye') return drop()
    if (m.t === 'frame') {
      // Größe prüfen – Seiten sind fremder Code
      if (!(m.buf instanceof ArrayBuffer) || m.w < 16 || m.h < 16 || m.w > 512 || m.h > 512 || m.buf.byteLength !== m.w * m.h * 4) return
      busy = busy.then(async () => {
        try {
          const r = await analyse(m)
          port.postMessage({ t: 'result', id: m.id, w: m.w, h: m.h, mask: r.mask, faces: r.faces, ms: r.ms }, r.mask ? [r.mask] : [])
        } catch (err) {
          port.postMessage({ t: 'error', id: m.id, msg: String(err) })
        }
      })
      return
    }
    if (m.t === 'bg' && /^[a-f0-9]{16}$/.test(String(m.id))) {
      void api.background(m.id).then((b) => {
        const buf = b ? b.slice().buffer : null
        port.postMessage({ t: 'bg', id: m.id, buf }, buf ? [buf] : [])
      })
      return
    }
    if (m.t === 'sr') {
      void api.asset('fsrcnn').then((b) => port.postMessage({ t: 'sr', json: new TextDecoder().decode(b) }))
    }
  }
  port.start()
  void engine.then(
    (e) => port.postMessage({ t: 'ready', gpu: e.gpu }),
    (err) => port.postMessage({ t: 'error', id: -1, msg: String(err) })
  )
}

window.addEventListener('message', (ev) => {
  if (ev.source === window && (ev.data as { visionClient?: boolean })?.visionClient && ev.ports[0]) serve(ev.ports[0])
})
report()
