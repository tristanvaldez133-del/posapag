import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const scryptAsync = promisify(scrypt)
const pinHashBytes = 64

export function normalizeUsername(username) {
  return username.trim().toLowerCase()
}

export function isValidUsername(username) {
  return /^[a-z0-9._-]{3,30}$/.test(username)
}

export function isValidPin(pin) {
  return /^\d{4}$/.test(pin)
}

export function isValidLoginPin(pin) {
  return isValidPin(pin) || /^\d{6,12}$/.test(pin)
}

export async function hashPin(pin) {
  const salt = randomBytes(16).toString('hex')
  const hash = Buffer.from(await scryptAsync(pin, salt, pinHashBytes)).toString('hex')
  return `${salt}:${hash}`
}

export async function verifyPin(pin, storedHash) {
  const [salt, hash] = storedHash.split(':')
  if (!salt || !hash || !/^[a-f\d]+$/i.test(hash)) return false

  const expected = Buffer.from(hash, 'hex')
  if (expected.length !== pinHashBytes) return false
  const actual = Buffer.from(await scryptAsync(pin, salt, pinHashBytes))
  return timingSafeEqual(actual, expected)
}

export function createSessionToken() {
  return randomBytes(32).toString('base64url')
}

export function hashSessionToken(token) {
  return createHash('sha256').update(token).digest('hex')
}
