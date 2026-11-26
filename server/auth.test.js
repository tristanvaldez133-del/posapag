import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createSessionToken,
  hashPin,
  hashSessionToken,
  isValidLoginPin,
  isValidPin,
  isValidUsername,
  normalizeUsername,
  verifyPin,
} from './auth.js'

test('normalizes usernames and validates allowed characters and lengths', () => {
  assert.equal(normalizeUsername('  Manager.One  '), 'manager.one')
  assert.equal(isValidUsername('manager_one-2'), true)
  assert.equal(isValidUsername('ab'), false)
  assert.equal(isValidUsername('invalid name'), false)
})

test('requires exactly 4 digits for new PINs', () => {
  assert.equal(isValidPin('8391'), true)
  assert.equal(isValidPin('83912'), false)
  assert.equal(isValidPin('839123'), false)
  assert.equal(isValidPin('83a1'), false)
})

test('accepts 4-digit PINs and existing 6-12 digit PINs at sign-in', () => {
  assert.equal(isValidLoginPin('8391'), true)
  assert.equal(isValidLoginPin('839123'), true)
  assert.equal(isValidLoginPin('839123456789'), true)
  assert.equal(isValidLoginPin('83912'), false)
  assert.equal(isValidLoginPin('8391234567890'), false)
})

test('stores a salted PIN hash and verifies only the matching PIN', async () => {
  const firstHash = await hashPin('8391')
  const secondHash = await hashPin('8391')

  assert.notEqual(firstHash, secondHash)
  assert.equal(await verifyPin('8391', firstHash), true)
  assert.equal(await verifyPin('1938', firstHash), false)
  assert.equal(await verifyPin('8391', 'malformed'), false)
})

test('creates opaque session tokens and stores only a deterministic token hash', () => {
  const firstToken = createSessionToken()
  const secondToken = createSessionToken()

  assert.notEqual(firstToken, secondToken)
  assert.notEqual(hashSessionToken(firstToken), firstToken)
  assert.equal(hashSessionToken(firstToken), hashSessionToken(firstToken))
})
