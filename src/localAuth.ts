export type LocalAccountRole = 'admin' | 'staff'

export type LocalAccount = {
  id: string
  username: string
  displayName: string
  role: LocalAccountRole
  pinHash: string
}

export type LocalAccountInput = {
  username: string
  displayName: string
  pin: string
}

const storageKey = 'apag.localAccounts.v1'
const hashIterations = 180_000

function bytesToHex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function hexToBytes(hex: string) {
  return Uint8Array.from(hex.match(/.{2}/g) ?? [], (byte) => Number.parseInt(byte, 16))
}

function isLocalAccount(value: unknown): value is LocalAccount {
  if (typeof value !== 'object' || value === null) return false
  const account = value as Partial<LocalAccount>
  return typeof account.id === 'string' &&
    typeof account.username === 'string' &&
    typeof account.displayName === 'string' &&
    (account.role === 'admin' || account.role === 'staff') &&
    typeof account.pinHash === 'string'
}

function readAccounts() {
  const stored = localStorage.getItem(storageKey)
  if (stored === null) return []
  const parsed: unknown = JSON.parse(stored)
  if (!Array.isArray(parsed) || !parsed.every(isLocalAccount)) {
    throw new Error('Local account data is invalid. Do not clear app data if you need to keep this device’s sales.')
  }
  return parsed
}

function writeAccounts(accounts: LocalAccount[]) {
  localStorage.setItem(storageKey, JSON.stringify(accounts))
}

export function getLocalAccounts() {
  return readAccounts()
}

export async function hashLocalPin(pin: string) {
  if (!/^\d{4}$/.test(pin)) throw new Error('PIN must be exactly 4 digits.')
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits'])
  const hash = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: hashIterations, hash: 'SHA-256' },
    key,
    256,
  )
  return `v1:${hashIterations}:${bytesToHex(salt)}:${bytesToHex(new Uint8Array(hash))}`
}

export async function verifyLocalPin(pin: string, storedHash: string) {
  if (!/^\d{4}$/.test(pin)) return false
  const match = /^v1:(\d+):([a-f\d]{32}):([a-f\d]{64})$/i.exec(storedHash)
  if (!match) return false
  const iterations = Number(match[1])
  if (!Number.isSafeInteger(iterations) || iterations < 100_000 || iterations > 1_000_000) return false

  const salt = hexToBytes(match[2])
  const expected = hexToBytes(match[3])
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits'])
  const actual = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    key,
    256,
  ))
  let difference = 0
  for (let index = 0; index < expected.length; index += 1) difference |= expected[index] ^ actual[index]
  return difference === 0
}

export async function createLocalAccount(input: LocalAccountInput, role: LocalAccountRole) {
  const username = input.username.trim().toLowerCase()
  const displayName = input.displayName.trim()
  if (!displayName || displayName.length > 60 || !/^[a-z0-9._-]{3,30}$/.test(username)) {
    throw new Error('Enter a name and a 3-30 character username using letters, numbers, dots, underscores, or hyphens.')
  }
  if (!/^\d{4}$/.test(input.pin)) throw new Error('PIN must be exactly 4 digits.')

  const accounts = readAccounts()
  if (accounts.some((account) => account.username === username)) throw new Error('That username is already in use on this device.')
  if (role === 'admin' && accounts.length) throw new Error('The administrator account has already been set up on this device.')
  if (role === 'staff' && !accounts.some((account) => account.role === 'admin')) {
    throw new Error('Set up the administrator account before adding staff.')
  }

  const account: LocalAccount = {
    id: crypto.randomUUID(),
    username,
    displayName,
    role,
    pinHash: await hashLocalPin(input.pin),
  }
  writeAccounts([...accounts, account])
  return account
}

export async function cacheCloudAccount(input: LocalAccountInput, role: LocalAccountRole) {
  const username = input.username.trim().toLowerCase()
  const displayName = input.displayName.trim()
  if (!displayName || displayName.length > 60 || !/^[a-z0-9._-]{3,30}$/.test(username)) {
    throw new Error('Cloud account details are invalid.')
  }
  const accounts = readAccounts()
  const existing = accounts.find((account) => account.username === username)
  const account: LocalAccount = {
    id: existing?.id ?? crypto.randomUUID(),
    username,
    displayName,
    role,
    pinHash: await hashLocalPin(input.pin),
  }
  writeAccounts(existing
    ? accounts.map((stored) => stored.username === username ? account : stored)
    : [...accounts, account])
  return account
}

export async function authenticateLocalAccount(username: string, pin: string) {
  const account = readAccounts().find((candidate) => candidate.username === username.trim().toLowerCase())
  if (!account || !await verifyLocalPin(pin, account.pinHash)) return null
  return account
}

export function removeLocalStaff(id: string) {
  const accounts = readAccounts()
  const account = accounts.find((candidate) => candidate.id === id)
  if (!account) return false
  if (account.role !== 'staff') throw new Error('The administrator account cannot be removed here.')
  writeAccounts(accounts.filter((candidate) => candidate.id !== id))
  return true
}

export function publicLocalAccount({ id, username, displayName, role }: LocalAccount): Omit<LocalAccount, 'pinHash'> {
  return { id, username, displayName, role }
}
