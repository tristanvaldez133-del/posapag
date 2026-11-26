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

export class CloudApiError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'CloudApiError'
    this.status = status
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${apiBaseUrl}${path}`, {
      ...init,
      credentials: 'include',
      headers: {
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
    throw new CloudApiError(message, response.status)
  }
  return body as T
}

export async function fetchCloudAccounts() {
  const response = await request<{ accounts: Array<{ username: string }> }>('/api/auth/accounts')
  return response.accounts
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
