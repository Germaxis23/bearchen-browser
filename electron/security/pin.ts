import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'

/**
 * PIN-Hashing per scrypt (für den PIN-Schutz von Lesezeichen-Ordnern und Webseiten).
 * Format: scrypt$N$r$p$<salt-b64>$<hash-b64>
 * Der Klartext-PIN verlässt den Main-Process nie in gespeicherter Form.
 */

const N = 2 ** 15
const R = 8
const P = 1
const KEYLEN = 32
const MAXMEM = 64 * 1024 * 1024

function derive(pin: string, salt: Buffer, n: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(pin.normalize('NFKC'), salt, KEYLEN, { N: n, r, p, maxmem: MAXMEM }, (err, key) =>
      err ? reject(err) : resolve(key)
    )
  })
}

export function isValidPin(pin: string): boolean {
  return typeof pin === 'string' && pin.length >= 4 && pin.length <= 64
}

export async function hashPin(pin: string): Promise<string> {
  if (!isValidPin(pin)) throw new Error('PIN muss 4–64 Zeichen lang sein.')
  const salt = randomBytes(16)
  const key = await derive(pin, salt, N, R, P)
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${key.toString('base64')}`
}

export async function verifyPin(pin: string, stored: string): Promise<boolean> {
  if (!isValidPin(pin) || typeof stored !== 'string') return false
  const parts = stored.split('$')
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false
  const [, n, r, p, saltB64, hashB64] = parts
  const expected = Buffer.from(hashB64, 'base64')
  try {
    const actual = await derive(pin, Buffer.from(saltB64, 'base64'), Number(n), Number(r), Number(p))
    return actual.length === expected.length && timingSafeEqual(actual, expected)
  } catch {
    return false
  }
}
