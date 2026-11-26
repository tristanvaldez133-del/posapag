import { createCipheriv, createDecipheriv, createHash, randomBytes, randomInt } from 'node:crypto'

const licenseAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

export function normalizeLicenseCode(code) {
  return code.trim().toUpperCase().replace(/[\s-]/g, '')
}

export function createLicenseCode() {
  return Array.from({ length: 10 }, () => licenseAlphabet[randomInt(licenseAlphabet.length)]).join('')
}

export function isValidLicenseCode(code) {
  if (typeof code !== 'string') return false
  const normalized = normalizeLicenseCode(code)
  return /^[A-HJ-NP-Z2-9]{10}$/.test(normalized) || /^APAG[A-F0-9]{32}$/.test(normalized)
}

export function hashLicenseCode(code) {
  return createHash('sha256').update(normalizeLicenseCode(code)).digest('hex')
}

function getEncryptionKey(secret) {
  if (typeof secret !== 'string' || !secret.trim()) {
    throw new Error('Set LICENSE_ENCRYPTION_KEY in the Render environment before creating licenses.')
  }
  const value = secret.trim()
  if (/^[a-f\d]{64}$/i.test(value)) return Buffer.from(value, 'hex')
  const decoded = Buffer.from(value, 'base64')
  if (decoded.length === 32) return decoded
  if (value.length < 32) {
    throw new Error('LICENSE_ENCRYPTION_KEY must be at least 32 characters or encode exactly 32 random bytes.')
  }
  return createHash('sha256').update(value, 'utf8').digest()
}

export function encryptLicenseCode(code, secret) {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', getEncryptionKey(secret), nonce)
  const ciphertext = Buffer.concat([cipher.update(code, 'utf8'), cipher.final()])
  return [nonce, cipher.getAuthTag(), ciphertext].map((part) => part.toString('base64url')).join('.')
}

export function decryptLicenseCode(encrypted, secret) {
  const [nonceValue, tagValue, ciphertextValue, extra] = encrypted.split('.')
  if (!nonceValue || !tagValue || !ciphertextValue || extra !== undefined) {
    throw new Error('Encrypted license code is invalid.')
  }
  const nonce = Buffer.from(nonceValue, 'base64url')
  const authTag = Buffer.from(tagValue, 'base64url')
  if (nonce.length !== 12 || authTag.length !== 16) throw new Error('Encrypted license code is invalid.')
  const decipher = createDecipheriv('aes-256-gcm', getEncryptionKey(secret), nonce)
  decipher.setAuthTag(authTag)
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertextValue, 'base64url')),
    decipher.final(),
  ]).toString('utf8')
}

export function isValidDeviceId(deviceId) {
  return typeof deviceId === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(deviceId)
}

export function parseLicenseSettings(input) {
  const activationLimit = Number(input?.activationLimit)
  const expiresAt = typeof input?.expiresAt === 'string' ? new Date(input.expiresAt) : null
  const name = typeof input?.name === 'string' ? input.name.trim() : ''
  if (!Number.isInteger(activationLimit) || activationLimit < 1 || activationLimit > 1000) {
    throw new Error('Activation limit must be a whole number from 1 to 1000.')
  }
  if (!expiresAt || !Number.isFinite(expiresAt.getTime())) {
    throw new Error('Enter a valid expiry date and time.')
  }
  if (expiresAt <= new Date()) {
    throw new Error('Expiry must be in the future.')
  }
  if (name.length > 80) throw new Error('License name cannot exceed 80 characters.')
  return { activationLimit, expiresAt, name }
}

export function isLicenseExpired(license, now = new Date()) {
  return !license.active || new Date(license.expiresAt) <= now
}
