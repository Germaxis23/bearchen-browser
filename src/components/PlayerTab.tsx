import { useEffect, useRef, useState } from 'react'
import { ExternalLink, FileAudio, FileVideo, FolderOpen, ListMusic, Repeat, Repeat1, SkipBack, SkipForward, Trash2, TriangleAlert } from 'lucide-react'

/**
 * Medienplayer-Tab für Dateien auf deinem PC.
 * Erkennt Format, Auflösung und Länge; spielt alles, was Chromium kann
 * (MP4/H.264, WebM/VP9/AV1, MKV, MOV, MP3, AAC/M4A, WAV, FLAC, OGG, Opus …).
 * Was nicht geht (z. B. AVI, WMV, FLV), wird klar gemeldet – mit „Mit Windows öffnen“.
 * Klang/Bild/Loop/Tempo steuert das Medien-Werkzeug in der Toolbar.
 */

export interface PlayerItem {
  name: string
  url: string
  path: string
}

interface Props {
  active: boolean
  /** von außen hinzugefügte Dateien (Downloads, Drag & Drop auf den Tab) */
  incoming: PlayerItem[]
  onIncomingHandled: () => void
}

type RepeatMode = 'off' | 'all' | 'one'

const VIDEO_EXT = new Set(['mp4', 'm4v', 'webm', 'mkv', 'mov', 'ogv', 'avi', 'wmv', 'flv', '3gp'])
/** Container, die Chromium grundsätzlich nicht abspielt */
const UNSUPPORTED = new Set(['avi', 'wmv', 'flv', 'wma'])
const ext = (name: string): string => name.split('.').pop()?.toLowerCase() ?? ''

interface Info {
  kind: 'video' | 'audio'
  width?: number
  height?: number
  duration?: number
  error?: string
}

function quality(h?: number): string {
  if (!h) return ''
  if (h >= 2100) return '4K'
  if (h >= 1400) return '1440p'
  if (h >= 1000) return '1080p'
  if (h >= 700) return '720p'
  return `${h}p`
}

const fmt = (s?: number): string => {
  if (!s || !Number.isFinite(s)) return ''
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = String(Math.floor(s % 60)).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}

export function PlayerTab({ active, incoming, onIncomingHandled }: Props) {
  const api = window.browser.media
  const [list, setList] = useState<PlayerItem[]>([])
  const [index, setIndex] = useState(0)
  const [info, setInfo] = useState<Info | null>(null)
  const [repeat, setRepeat] = useState<RepeatMode>('off')
  const [dragging, setDragging] = useState(false)
  const media = useRef<HTMLVideoElement>(null)
  const current = list[index]

  const add = (items: PlayerItem[], play = true): void => {
    if (!items.length) return
    setList((prev) => {
      const fresh = items.filter((i) => !prev.some((p) => p.path === i.path))
      if (play) {
        const first = prev.findIndex((p) => p.path === items[0].path)
        setIndex(first >= 0 ? first : prev.length)
      }
      return [...prev, ...fresh]
    })
  }

  useEffect(() => {
    if (incoming.length) {
      add(incoming)
      onIncomingHandled()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incoming])

  // Datei wechseln → Format vorab prüfen
  useEffect(() => {
    if (!current) return setInfo(null)
    const e = ext(current.name)
    const kind = VIDEO_EXT.has(e) ? 'video' : 'audio'
    setInfo(
      UNSUPPORTED.has(e)
        ? { kind, error: `.${e.toUpperCase()} ist ein älteres Windows-Format, das der Browser nicht abspielen kann.` }
        : { kind }
    )
  }, [current?.path])

  const next = (dir: 1 | -1, auto = false): void => {
    if (!list.length) return
    if (auto && repeat === 'one') {
      const m = media.current
      if (m) {
        m.currentTime = 0
        void m.play()
      }
      return
    }
    const n = index + dir
    if (n >= list.length) {
      if (repeat === 'all' || !auto) setIndex(0)
    } else setIndex(n < 0 ? list.length - 1 : n)
  }

  const onError = (): void => {
    const err = media.current?.error
    if (!current || !err) return
    const e = ext(current.name)
    const msg =
      err.code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED
        ? `Diese Datei (.${e}) nutzt einen Codec, den der Browser nicht kennt – typisch bei MKV mit AC3/DTS-Ton oder HEVC ohne passenden Treiber.`
        : err.code === MediaError.MEDIA_ERR_DECODE
          ? 'Die Datei ist beschädigt oder unvollständig.'
          : 'Die Datei konnte nicht gelesen werden.'
    setInfo((i) => ({ kind: i?.kind ?? 'video', error: msg }))
  }

  const drop = (ev: React.DragEvent): void => {
    ev.preventDefault()
    setDragging(false)
    const files = [...ev.dataTransfer.files]
    void Promise.all(files.map((f) => api.fileUrl(api.pathFor(f)))).then((r) => add(r.filter((x): x is PlayerItem => !!x)))
  }

  const isVideo = info?.kind === 'video'

  return (
    <div
      className={`absolute inset-0 flex flex-col bg-surface-0 text-fg md:flex-row ${active ? 'visible z-20' : 'invisible z-0'}`}
      onDragOver={(e) => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={drop}
    >
      {/* Bühne */}
      <div className="relative flex min-h-0 flex-1 flex-col bg-black">
        {current && !info?.error ? (
          <>
            <video
              ref={media}
              key={current.url}
              src={current.url}
              controls
              autoPlay
              crossOrigin="anonymous"
              // bei reinen Audiodateien nur die Steuerleiste unten zeigen
              className={isVideo ? 'min-h-0 w-full flex-1 object-contain' : 'order-last h-14 w-full shrink-0 bg-surface-1'}
              onLoadedMetadata={(e) => {
                const v = e.currentTarget
                setInfo({ kind: v.videoWidth > 0 ? 'video' : 'audio', width: v.videoWidth, height: v.videoHeight, duration: v.duration })
              }}
              onEnded={() => next(1, true)}
              onError={onError}
            />
            {!isVideo && (
              <div className="grid flex-1 place-items-center p-6 text-center">
                <div>
                  <div className="mx-auto mb-4 grid size-28 place-items-center rounded-3xl bg-accent/15 text-accent">
                    <FileAudio className="size-14" />
                  </div>
                  <div className="max-w-md truncate text-lg font-bold">{current.name}</div>
                </div>
              </div>
            )}
          </>
        ) : current && info?.error ? (
          <div className="grid flex-1 place-items-center p-6">
            <div className="w-full max-w-md rounded-2xl bg-surface-1 p-6 text-center ring-1 ring-line">
              <TriangleAlert className="mx-auto mb-3 size-10 text-accent" />
              <h2 className="font-bold">Format wird nicht unterstützt</h2>
              <p className="mt-2 text-sm text-fg-muted">{info.error}</p>
              <p className="mt-2 text-xs text-fg-subtle">Abspielbar: MP4, WebM, MKV (H.264/VP9/AV1 mit AAC/Opus), MOV, MP3, M4A, WAV, FLAC, OGG, Opus.</p>
              <button
                type="button"
                onClick={() => void api.openExternal(current.path)}
                className="mx-auto mt-4 flex h-11 items-center gap-2 rounded-lg bg-accent px-5 text-sm font-bold text-surface-0 hover:bg-accent-strong"
              >
                <ExternalLink className="size-4" /> Mit Windows-Programm öffnen
              </button>
            </div>
          </div>
        ) : (
          <div className="grid flex-1 place-items-center p-6">
            <div className={`w-full max-w-lg rounded-3xl border-2 border-dashed p-10 text-center transition-colors ${dragging ? 'border-accent bg-accent/10' : 'border-line'}`}>
              <FileVideo className="mx-auto mb-4 size-14 text-accent" />
              <h1 className="text-xl font-bold text-white">Medienplayer</h1>
              <p className="mt-2 text-sm text-fg-muted">Video- oder Audiodateien hierher ziehen oder öffnen.</p>
              <button
                type="button"
                onClick={() => void api.pickFiles().then((r) => add(r))}
                className="mx-auto mt-5 flex h-11 items-center gap-2 rounded-lg bg-accent px-5 text-sm font-bold text-surface-0 hover:bg-accent-strong"
              >
                <FolderOpen className="size-4" /> Dateien öffnen
              </button>
              <p className="mt-4 text-xs text-fg-subtle">MP4 · WebM · MKV · MOV · MP3 · M4A · WAV · FLAC · OGG · Opus</p>
            </div>
          </div>
        )}
        {dragging && current && <div className="pointer-events-none absolute inset-0 grid place-items-center bg-accent/15 text-lg font-bold text-white ring-4 ring-inset ring-accent">Zur Playlist hinzufügen</div>}
      </div>

      {/* Playlist */}
      {list.length > 0 && (
        <aside className="flex max-h-[40%] shrink-0 flex-col border-t border-line bg-surface-1 md:max-h-none md:w-80 md:border-l md:border-t-0">
          <div className="flex items-center gap-1 border-b border-line p-2">
            <ListMusic className="ml-1 size-4 text-accent" />
            <span className="mr-auto text-sm font-semibold">Playlist ({list.length})</span>
            <button type="button" className="grid size-8 place-items-center rounded-lg hover:bg-surface-3" onClick={() => next(-1)} aria-label="Vorheriger Titel">
              <SkipBack className="size-4" />
            </button>
            <button type="button" className="grid size-8 place-items-center rounded-lg hover:bg-surface-3" onClick={() => next(1)} aria-label="Nächster Titel">
              <SkipForward className="size-4" />
            </button>
            <button
              type="button"
              className={`grid size-8 place-items-center rounded-lg hover:bg-surface-3 ${repeat !== 'off' ? 'text-accent' : ''}`}
              onClick={() => setRepeat((r) => (r === 'off' ? 'all' : r === 'all' ? 'one' : 'off'))}
              aria-label={`Wiederholen: ${repeat === 'off' ? 'aus' : repeat === 'all' ? 'alle' : 'dieser Titel'}`}
              title={`Wiederholen: ${repeat === 'off' ? 'aus' : repeat === 'all' ? 'alle' : 'dieser Titel'}`}
            >
              {repeat === 'one' ? <Repeat1 className="size-4" /> : <Repeat className="size-4" />}
            </button>
            <button type="button" className="grid size-8 place-items-center rounded-lg hover:bg-surface-3" onClick={() => void api.pickFiles().then((r) => add(r, false))} aria-label="Dateien hinzufügen" title="Hinzufügen">
              <FolderOpen className="size-4" />
            </button>
          </div>
          {current && info && !info.error && (
            <div className="border-b border-line px-3 py-2 text-xs text-fg-muted">
              <span className="mr-2 rounded bg-surface-3 px-1.5 py-0.5 font-bold uppercase text-fg">{ext(current.name)}</span>
              {info.kind === 'video' && info.width ? `${info.width}×${info.height} · ${quality(info.height)} · ` : 'Audio · '}
              {fmt(info.duration)}
            </div>
          )}
          <ol className="min-h-0 flex-1 overflow-y-auto p-1">
            {list.map((item, i) => (
              <li key={item.path} className="group flex items-center">
                <button
                  type="button"
                  onClick={() => setIndex(i)}
                  aria-current={i === index}
                  className={`flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-2 text-left text-sm ${i === index ? 'bg-accent/15 font-semibold text-accent' : 'hover:bg-surface-3'}`}
                >
                  {VIDEO_EXT.has(ext(item.name)) ? <FileVideo className="size-4 shrink-0" /> : <FileAudio className="size-4 shrink-0" />}
                  <span className="truncate">{item.name}</span>
                </button>
                <button
                  type="button"
                  className="grid size-8 shrink-0 place-items-center rounded-lg text-fg-subtle opacity-0 hover:bg-surface-3 hover:text-danger focus:opacity-100 group-hover:opacity-100"
                  onClick={() => {
                    setList((prev) => prev.filter((_, j) => j !== i))
                    if (i < index || (i === index && index === list.length - 1)) setIndex((x) => Math.max(0, x - 1))
                  }}
                  aria-label={`${item.name} entfernen`}
                >
                  <Trash2 className="size-4" />
                </button>
              </li>
            ))}
          </ol>
        </aside>
      )}
    </div>
  )
}
