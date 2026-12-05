import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'

/**
 * Archive prüfen, entpacken und erstellen – mit dem in Windows 10/11 eingebauten tar.exe
 * (libarchive/bsdtar). Nichts wird nachinstalliert, nichts verlässt den Rechner.
 * - Entpacken: .zip, .7z, .rar, .tar, .tar.gz/.tgz, .tar.xz, .tar.bz2
 * - Erstellen: .zip und .7z (RAR ist ein geschlossenes Format – erstellen kann das nur WinRAR)
 */

const TAR = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
export const ARCHIVE_RE = /\.(zip|7z|rar|tar|tgz|tar\.gz|tar\.xz|txz|tar\.bz2|tbz2)$/i
export const DANGEROUS_RE = /\.(exe|scr|bat|cmd|com|pif|vbs|vbe|js|jse|wsf|wsh|ps1|psm1|msi|msp|lnk|hta|cpl|jar|reg|dll|appx|msix|iso|img|vhdx?)$/i

const GB = 1024 ** 3
const MB = 1024 ** 2
/** ab hier gilt ein Archiv als Zipbombe */
const MAX_TOTAL = 20 * GB
const MAX_RATIO = 200

export function tarAvailable(): boolean {
  return existsSync(TAR)
}

function run(args: string[], timeoutMs: number, cwd?: string): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(TAR, args, { timeout: timeoutMs, maxBuffer: 64 * MB, windowsHide: true, cwd }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? ((err as { code: number }).code) : 1) : 0
      resolve({ code, stdout: String(stdout), stderr: String(stderr) })
    })
  })
}

export interface ArchiveReport {
  files: number
  /** Summe der entpackten Größen */
  total: number
  /** Größe der Archivdatei */
  size: number
  bomb: string | null
  /** enthaltene Programme/Skripte */
  executables: string[]
  /** Liste konnte nicht gelesen werden (z. B. verschlüsselt) */
  unreadable: boolean
}

// ------------------------------------------------------------------ ZIP: Inhaltsverzeichnis selbst lesen
interface ZipEntry {
  name: string
  comp: number
  size: number
  offset: number
}

async function readZipDirectory(file: string): Promise<ZipEntry[] | null> {
  const fh = await open(file, 'r')
  try {
    const { size } = await fh.stat()
    const tailLen = Math.min(size, 66_000)
    const tail = Buffer.alloc(tailLen)
    await fh.read(tail, 0, tailLen, size - tailLen)
    const eocd = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
    if (eocd < 0) return null
    let count = tail.readUInt16LE(eocd + 10)
    let cdSize = tail.readUInt32LE(eocd + 12)
    let cdOffset = tail.readUInt32LE(eocd + 16)
    // ZIP64
    const loc = eocd - 20
    if ((count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) && loc >= 0 && tail.readUInt32LE(loc) === 0x07064b50) {
      const z64Off = Number(tail.readBigUInt64LE(loc + 8))
      const z = Buffer.alloc(56)
      await fh.read(z, 0, 56, z64Off)
      if (z.readUInt32LE(0) === 0x06064b50) {
        count = Number(z.readBigUInt64LE(32))
        cdSize = Number(z.readBigUInt64LE(40))
        cdOffset = Number(z.readBigUInt64LE(48))
      }
    }
    if (cdSize > 256 * MB || cdOffset + cdSize > size) return null
    const cd = Buffer.alloc(cdSize)
    await fh.read(cd, 0, cdSize, cdOffset)
    const entries: ZipEntry[] = []
    let p = 0
    while (p + 46 <= cd.length && cd.readUInt32LE(p) === 0x02014b50 && entries.length < 2_000_000) {
      let comp = cd.readUInt32LE(p + 20)
      let usize = cd.readUInt32LE(p + 24)
      const nameLen = cd.readUInt16LE(p + 28)
      const extraLen = cd.readUInt16LE(p + 30)
      const commentLen = cd.readUInt16LE(p + 32)
      let offset = cd.readUInt32LE(p + 42)
      const name = cd.toString('utf8', p + 46, p + 46 + nameLen)
      // ZIP64-Zusatzfeld: echte Größen, wenn 0xFFFFFFFF eingetragen ist
      let e = p + 46 + nameLen
      const end = e + extraLen
      while (e + 4 <= end) {
        const id = cd.readUInt16LE(e)
        const len = cd.readUInt16LE(e + 2)
        if (id === 0x0001) {
          let q = e + 4
          if (usize === 0xffffffff && q + 8 <= e + 4 + len) (usize = Number(cd.readBigUInt64LE(q))), (q += 8)
          if (comp === 0xffffffff && q + 8 <= e + 4 + len) (comp = Number(cd.readBigUInt64LE(q))), (q += 8)
          if (offset === 0xffffffff && q + 8 <= e + 4 + len) offset = Number(cd.readBigUInt64LE(q))
        }
        e += 4 + len
      }
      entries.push({ name, comp, size: usize, offset })
      p = end + commentLen
    }
    return entries.length || count === 0 ? entries : null
  } finally {
    await fh.close()
  }
}

/** Liste per tar -tv (für 7z, rar, tar.*): Größe steht in Spalte 5. */
async function listWithTar(file: string): Promise<{ name: string; size: number }[] | null> {
  const { code, stdout } = await run(['-tvf', file], 60_000)
  if (code !== 0) return null
  const out: { name: string; size: number }[] = []
  for (const line of stdout.split(/\r?\n/)) {
    const m = line.match(/^\S+\s+\d+\s+\S+\s+\S+\s+(\d+)\s+\S+\s+\d+\s+\S+\s+(.+)$/)
    if (m) out.push({ size: Number(m[1]), name: m[2] })
  }
  return out
}

export async function inspectArchive(file: string): Promise<ArchiveReport> {
  const size = statSync(file).size
  const report: ArchiveReport = { files: 0, total: 0, size, bomb: null, executables: [], unreadable: false }
  let entries: { name: string; size: number; offset?: number }[] | null = null

  if (/\.zip$/i.test(file)) {
    const zip = await readZipDirectory(file).catch(() => null)
    if (zip) {
      entries = zip
      // „überlappende“ Zipbombe: viele Einträge zeigen auf dieselben Daten
      const offsets = new Set(zip.map((z) => z.offset))
      if (zip.length > 10 && offsets.size < zip.length * 0.9) report.bomb = 'Einträge überlappen sich (typischer Zipbomben-Trick)'
    }
  }
  entries ??= await listWithTar(file)
  if (!entries) {
    report.unreadable = true
    return report
  }

  report.files = entries.length
  report.total = entries.reduce((s, e) => s + e.size, 0)
  report.executables = entries.map((e) => e.name).filter((n) => DANGEROUS_RE.test(n)).slice(0, 20)
  const nested = entries.filter((e) => ARCHIVE_RE.test(e.name)).length
  if (!report.bomb && report.total > MAX_TOTAL) report.bomb = `würde ${Math.round(report.total / GB)} GB entpacken`
  if (!report.bomb && report.total > 500 * MB && report.total / Math.max(size, 1) > MAX_RATIO)
    report.bomb = `extrem stark gepackt (1 : ${Math.round(report.total / size)})`
  if (!report.bomb && nested >= 10 && report.total / Math.max(size, 1) > 50) report.bomb = `${nested} verschachtelte Archive`
  return report
}

function uniqueDir(base: string): string {
  let dir = base
  for (let i = 2; existsSync(dir); i++) dir = `${base} (${i})`
  return dir
}

/** Entpackt neben das Archiv in einen eigenen Ordner. Prüft vorher auf Zipbomben. */
export async function extractArchive(file: string): Promise<string> {
  if (!tarAvailable()) throw new Error('tar.exe von Windows wurde nicht gefunden.')
  const report = await inspectArchive(file)
  if (report.bomb) throw new Error(`Nicht entpackt – mögliche Zipbombe: ${report.bomb}.`)
  const name = basename(file).replace(ARCHIVE_RE, '') || basename(file, extname(file))
  const dest = uniqueDir(join(dirname(file), name))
  mkdirSync(dest, { recursive: true })
  // bsdtar entfernt absolute Pfade und „..“ von selbst (Schutz vor Zip-Slip)
  const { code, stderr } = await run(['-xf', file, '-C', dest], 15 * 60_000)
  if (code !== 0) throw new Error(stderr.split(/\r?\n/).find(Boolean)?.replace(/^tar(\.exe)?:\s*/, '') || 'Entpacken fehlgeschlagen (verschlüsselt oder beschädigt?).')
  return dest
}

/** Packt Dateien/Ordner (alle im selben Ordner) in out (.zip oder .7z). */
export async function createArchive(sources: string[], out: string): Promise<string> {
  if (!tarAvailable()) throw new Error('tar.exe von Windows wurde nicht gefunden.')
  if (!/\.(zip|7z)$/i.test(out)) throw new Error('Nur .zip und .7z können erstellt werden.')
  const parent = dirname(sources[0])
  if (sources.some((s) => dirname(s) !== parent)) throw new Error('Alle Dateien müssen im selben Ordner liegen.')
  const { code, stderr } = await run(['-a', '-cf', out, '-C', parent, ...sources.map((s) => basename(s))], 30 * 60_000)
  if (code !== 0) throw new Error(stderr.split(/\r?\n/).find(Boolean)?.replace(/^tar(\.exe)?:\s*/, '') || 'Packen fehlgeschlagen.')
  return out
}
