/**
 * Erzeugt alle Grafiken für App und Installer aus build/logo.svg:
 *   build/icon.ico   – App-/Installer-Icon (16–256 px, PNG-komprimiert)
 *   build/icon.png   – 512 px
 *   build/installerSidebar.bmp / uninstallerSidebar.bmp – 164×314 (Willkommen/Fertig)
 *   build/installerHeader.bmp – 150×57 (Kopfzeile der übrigen Seiten)
 *   src/assets/logo.svg – Logo für die Oberfläche
 *
 * Aufruf: npm run assets
 */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const build = join(root, 'build')
const logo = readFileSync(join(build, 'logo.svg'))

// ---------------------------------------------------------------- ICO
async function writeIco() {
  const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256]
  const pngs = await Promise.all(sizes.map((s) => sharp(logo, { density: 384 }).resize(s, s).png().toBuffer()))
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(sizes.length, 4)
  const entries = []
  let offset = 6 + 16 * sizes.length
  sizes.forEach((s, i) => {
    const e = Buffer.alloc(16)
    e.writeUInt8(s >= 256 ? 0 : s, 0)
    e.writeUInt8(s >= 256 ? 0 : s, 1)
    e.writeUInt8(0, 2)
    e.writeUInt8(0, 3)
    e.writeUInt16LE(1, 4)
    e.writeUInt16LE(32, 6)
    e.writeUInt32LE(pngs[i].length, 8)
    e.writeUInt32LE(offset, 12)
    offset += pngs[i].length
    entries.push(e)
  })
  writeFileSync(join(build, 'icon.ico'), Buffer.concat([header, ...entries, ...pngs]))
  await sharp(logo, { density: 384 }).resize(512, 512).png().toFile(join(build, 'icon.png'))
}

// ---------------------------------------------------------------- BMP (24 Bit, für NSIS)
async function writeBmp(svg, width, height, file) {
  const { data } = await sharp(Buffer.from(svg)).resize(width, height).flatten({ background: '#ffffff' }).raw().toBuffer({ resolveWithObject: true })
  const rowSize = Math.ceil((width * 3) / 4) * 4
  const pixelBytes = rowSize * height
  const buf = Buffer.alloc(54 + pixelBytes)
  buf.write('BM', 0)
  buf.writeUInt32LE(54 + pixelBytes, 2)
  buf.writeUInt32LE(54, 10)
  buf.writeUInt32LE(40, 14)
  buf.writeInt32LE(width, 18)
  buf.writeInt32LE(height, 22)
  buf.writeUInt16LE(1, 26)
  buf.writeUInt16LE(24, 28)
  buf.writeUInt32LE(pixelBytes, 34)
  for (let y = 0; y < height; y++) {
    const srcRow = (height - 1 - y) * width * 3 // BMP speichert von unten nach oben
    for (let x = 0; x < width; x++) {
      const s = srcRow + x * 3
      const d = 54 + y * rowSize + x * 3
      buf[d] = data[s + 2]
      buf[d + 1] = data[s + 1]
      buf[d + 2] = data[s]
    }
  }
  writeFileSync(join(build, file), buf)
}

const logoInner = logo.toString().replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '')

/** Seitenbild: dunkler Verlauf, Honig-Glühen, Logo, Name, Claim. Doppelte Auflösung → scharf. */
function sidebarSvg(title) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="328" height="628" viewBox="0 0 164 314">
  <defs>
    <linearGradient id="s-bg" x1="0" y1="0" x2="0.4" y2="1">
      <stop offset="0" stop-color="#1c1f27"/><stop offset="1" stop-color="#0b0d11"/>
    </linearGradient>
    <radialGradient id="s-glow" cx="0.5" cy="0.36" r="0.55">
      <stop offset="0" stop-color="#f5a524" stop-opacity="0.55"/><stop offset="1" stop-color="#f5a524" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="164" height="314" fill="url(#s-bg)"/>
  <rect width="164" height="314" fill="url(#s-glow)"/>
  <g fill="#f5a524" opacity="0.18">
    <circle cx="22" cy="40" r="3"/><circle cx="140" cy="60" r="2"/><circle cx="130" cy="200" r="3"/>
    <circle cx="30" cy="230" r="2"/><circle cx="84" cy="22" r="2"/><circle cx="148" cy="280" r="2"/>
  </g>
  <svg x="37" y="62" width="90" height="90" viewBox="0 0 512 512">${logoInner}</svg>
  <text x="82" y="186" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="17" font-weight="700" fill="#ffffff">Bärchen</text>
  <text x="82" y="206" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="17" font-weight="700" fill="#ffffff">Browser</text>
  <rect x="58" y="218" width="48" height="3" rx="1.5" fill="#f5a524"/>
  <text x="82" y="240" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="9.5" fill="#c8ced8">${title}</text>
  <text x="82" y="296" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="7.5" fill="#7d8697">Ohne Tracking · Mit Werbeblocker</text>
</svg>`
}

const headerSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="114" viewBox="0 0 150 57">
  <rect width="150" height="57" fill="#ffffff"/>
  <svg x="96" y="6" width="45" height="45" viewBox="0 0 512 512">${logoInner}</svg>
</svg>`

mkdirSync(join(root, 'src', 'assets'), { recursive: true })
await writeIco()
await writeBmp(sidebarSvg('Schnell. Privat. Deins.'), 164, 314, 'installerSidebar.bmp')
await writeBmp(sidebarSvg('Schade, dass du gehst.'), 164, 314, 'uninstallerSidebar.bmp')
await writeBmp(headerSvg, 150, 57, 'installerHeader.bmp')
copyFileSync(join(build, 'logo.svg'), join(root, 'src', 'assets', 'logo.svg'))
console.log('Grafiken erzeugt.')
