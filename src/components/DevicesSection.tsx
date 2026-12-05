import { useCallback, useEffect, useRef, useState } from 'react'
import { Camera, CameraOff, Headphones, Mic, MicOff, Volume2 } from 'lucide-react'
import type { DevicePrefs, DeviceRef, Settings } from '@shared/types'
import { CameraFxPanel } from './CameraFxPanel'

/**
 * Einstellungen → Audio & Kamera.
 * Zeigt alle erkannten Geräte; „Windows-Standard“ übernimmt automatisch, was in Windows
 * eingestellt ist. Eine Auswahl gilt für alle Webseiten (Zuordnung über den Gerätenamen).
 */

interface Props {
  settings: Settings
  onChange: (patch: Partial<Settings>) => void
}

type Kind = 'audiooutput' | 'audioinput' | 'videoinput'
const PREF_KEY: Record<Kind, keyof DevicePrefs> = { audiooutput: 'output', audioinput: 'input', videoinput: 'camera' }

interface Dev {
  id: string
  label: string
  ref: DeviceRef
}

/** „Mikrofon (Logitech StreamCam) (046d:0893)“ → ohne USB-Kennung */
const pretty = (label: string): string => label.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, '').replace(/^(Default|Standard|Communications|Kommunikation) - /, '')

async function listDevices(): Promise<{ lists: Record<Kind, Dev[]>; defaults: Record<Kind, string> }> {
  const all = await navigator.mediaDevices.enumerateDevices()
  const lists: Record<Kind, Dev[]> = { audiooutput: [], audioinput: [], videoinput: [] }
  const defaults: Record<Kind, string> = { audiooutput: '', audioinput: '', videoinput: '' }
  for (const d of all) {
    const kind = d.kind as Kind
    if (d.deviceId === 'default') {
      defaults[kind] = pretty(d.label)
      continue
    }
    if (d.deviceId === 'communications') continue
    const nth = lists[kind].filter((x) => x.label === d.label).length
    lists[kind].push({ id: d.deviceId, label: d.label, ref: { label: d.label, nth } })
  }
  // Kamera hat keinen „default“-Eintrag: Windows nimmt die erste
  defaults.videoinput = pretty(lists.videoinput[0]?.label ?? '')
  return { lists, defaults }
}

const findDev = (list: Dev[], ref: DeviceRef | null): Dev | undefined =>
  ref ? (list.filter((d) => d.label === ref.label)[ref.nth] ?? list.find((d) => d.label === ref.label)) : undefined

const select = 'h-11 w-full rounded-lg bg-surface-2 px-3 text-sm ring-1 ring-line focus:outline-none focus:ring-2 focus:ring-accent'
const btn = 'flex h-10 shrink-0 items-center justify-center gap-2 rounded-lg bg-surface-3 px-4 text-sm font-semibold hover:bg-surface-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

export function DevicesSection({ settings, onChange }: Props) {
  const [data, setData] = useState<Awaited<ReturnType<typeof listDevices>> | null>(null)
  const [error, setError] = useState('')
  const [level, setLevel] = useState<number | null>(null)
  const [camOn, setCamOn] = useState(false)
  const video = useRef<HTMLVideoElement>(null)
  const micStream = useRef<{ stream: MediaStream; ctx: AudioContext; raf: number } | null>(null)
  const camStream = useRef<MediaStream | null>(null)
  const prefs = settings.mediaDevices

  const refresh = useCallback(() => {
    listDevices()
      .then(setData)
      .catch((e: Error) => setError(e.message))
  }, [])

  useEffect(() => {
    refresh()
    navigator.mediaDevices.addEventListener('devicechange', refresh)
    return () => navigator.mediaDevices.removeEventListener('devicechange', refresh)
  }, [refresh])

  const stopMic = (): void => {
    const m = micStream.current
    if (!m) return
    cancelAnimationFrame(m.raf)
    m.stream.getTracks().forEach((t) => t.stop())
    void m.ctx.close()
    micStream.current = null
    setLevel(null)
  }
  const stopCam = (): void => {
    camStream.current?.getTracks().forEach((t) => t.stop())
    camStream.current = null
    setCamOn(false)
  }
  useEffect(() => () => (stopMic(), stopCam()), [])

  const chosenId = (kind: Kind): string | undefined => (data ? findDev(data.lists[kind], prefs[PREF_KEY[kind]])?.id : undefined)

  const startMic = async (): Promise<void> => {
    stopMic()
    try {
      const id = chosenId('audioinput')
      const stream = await navigator.mediaDevices.getUserMedia({ audio: id ? { deviceId: { exact: id } } : true })
      const ctx = new AudioContext()
      const an = ctx.createAnalyser()
      an.fftSize = 1024
      ctx.createMediaStreamSource(stream).connect(an)
      const buf = new Float32Array(an.fftSize)
      const tick = (): void => {
        an.getFloatTimeDomainData(buf)
        let peak = 0
        for (const v of buf) peak = Math.max(peak, Math.abs(v))
        setLevel(Math.min(1, peak * 1.4))
        if (micStream.current) micStream.current.raf = requestAnimationFrame(tick)
      }
      micStream.current = { stream, ctx, raf: requestAnimationFrame(tick) }
    } catch (e) {
      setError(`Mikrofon nicht verfügbar: ${(e as Error).message}`)
    }
  }

  // Ein-/Ausschalten der Verbesserung braucht einen frischen Kamera-Stream
  const camFxOn = !!settings.mediaFx.camera?.enabled
  const firstFx = useRef(true)
  useEffect(() => {
    if (firstFx.current) {
      firstFx.current = false
      return
    }
    if (camStream.current) window.setTimeout(() => void startCam(), 150)
  }, [camFxOn])

  const startCam = async (): Promise<void> => {
    stopCam()
    try {
      const id = chosenId('videoinput')
      const stream = await navigator.mediaDevices.getUserMedia({ video: id ? { deviceId: { exact: id }, width: 1280 } : { width: 1280 } })
      camStream.current = stream
      setCamOn(true)
      requestAnimationFrame(() => {
        if (video.current) video.current.srcObject = stream
      })
    } catch (e) {
      setError(`Kamera nicht verfügbar – wird sie gerade von einem anderen Programm benutzt? (${(e as Error).message})`)
    }
  }

  const testTone = async (): Promise<void> => {
    const ctx = new AudioContext()
    const id = chosenId('audiooutput')
    if (id) await (ctx as AudioContext & { setSinkId(id: string): Promise<void> }).setSinkId(id).catch(() => undefined)
    const t = ctx.currentTime
    const g = ctx.createGain()
    g.gain.setValueAtTime(0, t)
    g.gain.linearRampToValueAtTime(0.25, t + 0.02)
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9)
    g.connect(ctx.destination)
    for (const [f, d] of [[523.25, 0], [659.25, 0.12], [783.99, 0.24]] as const) {
      const o = ctx.createOscillator()
      o.frequency.value = f
      o.connect(g)
      o.start(t + d)
      o.stop(t + 0.9)
    }
    setTimeout(() => void ctx.close(), 1200)
  }

  const setPref = (kind: Kind, value: string): void => {
    const dev = data?.lists[kind].find((d) => d.id === value)
    onChange({ mediaDevices: { ...prefs, [PREF_KEY[kind]]: dev ? dev.ref : null } })
    if (kind === 'audioinput' && micStream.current) setTimeout(() => void startMic(), 50)
    if (kind === 'videoinput' && camStream.current) setTimeout(() => void startCam(), 50)
  }

  // als Funktion aufgerufen (kein eigenes Bauteil), damit die Auswahl beim Pegel-Update nicht neu entsteht
  const picker = (kind: Kind, label: string, icon: React.ReactNode) => {
    const list = data?.lists[kind] ?? []
    const ref = prefs[PREF_KEY[kind]]
    const current = findDev(list, ref)
    return (
      <div>
        <label className="mb-1.5 flex items-center gap-2 text-sm font-semibold">
          {icon}
          {label}
          <span className="font-normal text-fg-subtle">({list.length} erkannt)</span>
        </label>
        <select className={select} value={current?.id ?? ''} onChange={(e) => setPref(kind, e.target.value)}>
          <option value="">Windows-Standard{data?.defaults[kind] ? ` – ${data.defaults[kind]}` : ''}</option>
          {list.map((d) => (
            <option key={d.id} value={d.id}>
              {pretty(d.label) || 'Unbenanntes Gerät'}
            </option>
          ))}
        </select>
        {ref && !current && data && (
          <p className="mt-1 text-xs text-danger">„{pretty(ref.label)}“ ist gerade nicht angeschlossen – bis dahin wird der Windows-Standard benutzt.</p>
        )}
      </div>
    )
  }

  return (
    <>
      <section className="space-y-5 rounded-2xl bg-surface-1 p-5 ring-1 ring-line">
        <div>
          <h2 className="text-base font-semibold">Audio</h2>
          <p className="text-sm text-fg-muted">
            „Windows-Standard“ folgt automatisch dem, was in Windows eingestellt ist. Wählst du ein Gerät, nutzen es alle Webseiten (YouTube, Discord, Meet …).
          </p>
        </div>
        <div className="flex flex-col gap-2 md:flex-row md:items-end">
          <div className="min-w-0 flex-1">
            {picker('audiooutput', 'Ausgabe (Kopfhörer / Lautsprecher)', <Headphones className="size-4 text-accent" />)}
          </div>
          <button type="button" className={btn} onClick={() => void testTone()}>
            <Volume2 className="size-4" /> Testton
          </button>
        </div>
        <div className="flex flex-col gap-2 md:flex-row md:items-end">
          <div className="min-w-0 flex-1">
            {picker('audioinput', 'Eingabe (Mikrofon / Headset)', <Mic className="size-4 text-accent" />)}
          </div>
          <button type="button" className={btn} onClick={() => (level === null ? void startMic() : stopMic())} aria-pressed={level !== null}>
            {level === null ? <Mic className="size-4" /> : <MicOff className="size-4" />}
            {level === null ? 'Mikro testen' : 'Test beenden'}
          </button>
        </div>
        {level !== null && (
          <div>
            <div className="h-3 overflow-hidden rounded-full bg-surface-3" role="meter" aria-label="Mikrofon-Pegel" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level * 100)}>
              <div className={`h-full rounded-full transition-[width] duration-75 ${level > 0.9 ? 'bg-danger' : 'bg-ok'}`} style={{ width: `${level * 100}%` }} />
            </div>
            <p className="mt-1 text-xs text-fg-subtle">Sprich etwas – der Balken sollte sich bewegen. Rot heißt: zu laut.</p>
          </div>
        )}
      </section>

      <section className="space-y-4 rounded-2xl bg-surface-1 p-5 ring-1 ring-line">
        <h2 className="text-base font-semibold">Kamera</h2>
        <div className="flex flex-col gap-2 md:flex-row md:items-end">
          <div className="min-w-0 flex-1">
            {picker('videoinput', 'Kamera', <Camera className="size-4 text-accent" />)}
          </div>
          <button type="button" className={btn} onClick={() => (camOn ? stopCam() : void startCam())} aria-pressed={camOn}>
            {camOn ? <CameraOff className="size-4" /> : <Camera className="size-4" />}
            {camOn ? 'Vorschau aus' : 'Vorschau'}
          </button>
        </div>
        {camOn && <video ref={video} autoPlay muted playsInline className="aspect-video w-full max-w-xl rounded-xl bg-black object-contain ring-1 ring-line" />}
        <CameraFxPanel fx={settings.mediaFx} previewing={camOn} onChange={(camera) => onChange({ mediaFx: { ...settings.mediaFx, camera } })} />
        {error && <p className="text-sm text-danger">{error}</p>}
      </section>
    </>
  )
}
