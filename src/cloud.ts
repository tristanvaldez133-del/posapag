export type CloudUser = {
  id: string
  username: string
  displayName: string
  role: 'admin' | 'staff'
}

export type CloudRecord = { id: string | number }
export type CloudStore = 'products' | 'transactions'
export type CloudChange = {
  key: string
  store: CloudStore
  type: 'put' | 'delete'
  id: string | number
  record?: CloudRecord
}

const apiBaseUrl = (
  import.meta.env.VITE_API_BASE_URL ||
  (import.meta.env.PROD ? 'https://posapag.onrender.com' : '')
).replace(/\/+$/, '')
const licenseStorageKey = 'apag.posLicense.v1'
const deviceIdStorageKey = 'apag.posDeviceId.v1'

type StoredLicense = { deviceToken: string; expiresAt: string }

function getDeviceId() {
  const stored = localStorage.getItem(deviceIdStorageKey)
  if (stored) return stored
  const deviceId = crypto.randomUUID()
  localStorage.setItem(deviceIdStorageKey, deviceId)
  return deviceId
}

function getStoredLicense(): StoredLicense | null {
  const stored = localStorage.getItem(licenseStorageKey)
  if (!stored) return null
  try {
    const parsed: unknown = JSON.parse(stored)
    if (typeof parsed !== 'object' || parsed === null || !('deviceToken' in parsed) ||
      typeof parsed.deviceToken !== 'string' || !('expiresAt' in parsed) || typeof parsed.expiresAt !== 'string') return null
    return { deviceToken: parsed.deviceToken, expiresAt: parsed.expiresAt }
  } catch {
    return null
  }
}

export class CloudApiError extends Error {
  readonly status: number
  readonly expired: boolean
  readonly licenseRequired: boolean

  constructor(message: string, status: number, expired = false, licenseRequired = false) {
    super(message)
    this.name = 'CloudApiError'
    this.status = status
    this.expired = expired
    this.licenseRequired = licenseRequired
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    const license = getStoredLicense()
    response = await fetch(`${apiBaseUrl}${path}`, {
      ...init,
      credentials: 'include',
      headers: {
        'X-Pos-Device': getDeviceId(),
        ...(license ? { 'X-Pos-License': license.deviceToken } : {}),
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...init?.headers,
      },
    })
  } catch {
    throw new CloudApiError('Cloud server is unreachable.', 0)
  }
  const body: unknown = await response.json().catch(() => ({}))
  if (!response.ok) {
    const message = typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string'
      ? body.error
      : 'Cloud request failed.'
    const expired = typeof body === 'object' && body !== null && 'expired' in body && body.expired === true
    const licenseRequired = typeof body === 'object' && body !== null && 'licenseRequired' in body && body.licenseRequired === true
    if (expired || licenseRequired) {
      localStorage.setItem('apag.posLicense.blocked', expired ? 'expired' : 'activation')
      window.dispatchEvent(new CustomEvent('apag:license-blocked', { detail: { expired, licenseRequired } }))
    }
    throw new CloudApiError(message, response.status, expired, licenseRequired)
  }
  return body as T
}

export async function fetchCloudAccounts() {
  const response = await request<{ accounts: Array<{ username: string }> }>('/api/auth/accounts')
  return response.accounts
}

export async function activatePosLicense(code: string) {
  const response = await request<{ deviceToken: string; expiresAt: string }>('/api/license/activate', {
    method: 'POST',
    body: JSON.stringify({ code, deviceId: getDeviceId() }),
  })
  localStorage.setItem(licenseStorageKey, JSON.stringify(response))
  localStorage.removeItem('apag.posLicense.blocked')
  return response
}

export async function validatePosLicense() {
  const response = await request<{ active: boolean; expiresAt: string }>('/api/license/status')
  localStorage.setItem(licenseStorageKey, JSON.stringify({
    deviceToken: getStoredLicense()?.deviceToken,
    expiresAt: response.expiresAt,
  }))
  localStorage.removeItem('apag.posLicense.blocked')
  return response
}

export function readStoredPosLicense() {
  return getStoredLicense()
}

export async function signInToCloud(username: string, pin: string) {
  const response = await request<{ user: CloudUser }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, pin }),
  })
  return response.user
}

export async function signOutFromCloud() {
  await request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' })
}

export async function readCloudStaff() {
  const response = await request<{ staff: CloudUser[] }>('/api/auth/staff')
  return response.staff
}

export async function createCloudStaff(input: { username: string; displayName: string; pin: string }) {
  const response = await request<{ staff: CloudUser }>('/api/auth/staff', {
    method: 'POST',
    body: JSON.stringify(input),
  })
  return response.staff
}

export async function removeCloudStaff(id: string) {
  await request<{ ok: boolean }>(`/api/auth/staff/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export async function readCloudData<TProduct extends CloudRecord, TTransaction extends CloudRecord>() {
  return request<{ products: TProduct[]; transactions: TTransaction[] }>('/api/sync')
}

export async function writeCloudChanges(changes: CloudChange[]) {
  return request<{ accepted: number }>('/api/sync', {
    method: 'POST',
    body: JSON.stringify({ changes }),
  })
}
