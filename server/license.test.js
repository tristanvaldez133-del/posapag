import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createLicenseCode, decryptLicenseCode, encryptLicenseCode, hashLicenseCode, isLicenseExpired, isValidDeviceId, isValidLicenseCode, normalizeLicenseCode, parseLicenseSettings } from './license.js'

test('license codes normalize spaces and hyphens before hashing', () => {
  const code = createLicenseCode()
  assert.match(code, /^[A-HJ-NP-Z2-9]{10}$/)
  assert.equal(hashLicenseCode(code), hashLicenseCode(` ${code.toLowerCase().replace('-', ' - ')} `))
  assert.equal(normalizeLicenseCode(' apag-1234 '), 'APAG1234')
  assert.equal(isValidLicenseCode(code), true)
  assert.equal(isValidLicenseCode('APAG-0123456789ABCDEF0123456789ABCDEF'), true)
  assert.equal(isValidLicenseCode('SHORT'), false)
})

test('validates activation limits and future expiry dates', () => {
  const expiresAt = new Date(Date.now() + 60_000).toISOString()
  assert.equal(parseLicenseSettings({ activationLimit: '3', expiresAt, name: 'POS branch' }).activationLimit, 3)
  assert.throws(() => parseLicenseSettings({ activationLimit: 0, expiresAt }))
  assert.throws(() => parseLicenseSettings({ activationLimit: 2, expiresAt: 'invalid' }))
  assert.throws(() => parseLicenseSettings({ activationLimit: 2, expiresAt: new Date(0).toISOString() }))
})

test('encrypts license codes for storage and rejects modified ciphertext', () => {
  const code = createLicenseCode()
  const secrets = [
    Buffer.alloc(32, 7).toString('base64'),
    Buffer.alloc(32, 8).toString('hex'),
    'render-generated-secret-with-enough-random-characters-0123456789',
  ]
  for (const secret of secrets) {
    const encrypted = encryptLicenseCode(code, secret)
    assert.notEqual(encrypted, code)
    assert.equal(decryptLicenseCode(encrypted, secret), code)
  }
  const encrypted = encryptLicenseCode(code, secrets[0])
  const [nonce, tag, ciphertext] = encrypted.split('.')
  const alteredTag = `${tag.slice(0, -1)}${tag.endsWith('A') ? 'B' : 'A'}`
  assert.throws(() => decryptLicenseCode(`${nonce}.${alteredTag}.${ciphertext}`, secrets[0]))
  assert.throws(() => encryptLicenseCode(code, ''))
  assert.throws(() => encryptLicenseCode(code, 'short'))
})

test('validates device ids and treats inactive or elapsed licenses as expired', () => {
  assert.equal(isValidDeviceId('f47ac10b-58cc-4372-a567-0e02b2c3d479'), true)
  assert.equal(isValidDeviceId('not-a-device-id'), false)
  const now = new Date()
  assert.equal(isLicenseExpired({ active: true, expiresAt: new Date(now.getTime() + 1000) }, now), false)
  assert.equal(isLicenseExpired({ active: true, expiresAt: now }, now), true)
  assert.equal(isLicenseExpired({ active: false, expiresAt: new Date(now.getTime() + 1000) }, now), true)
})
