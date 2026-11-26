import { createHash, randomInt } from 'node:crypto'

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
