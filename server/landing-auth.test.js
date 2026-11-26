import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { once } from 'node:events'

process.env.NETLIFY = 'true'
process.env.API_ONLY = 'true'
process.env.LANDING_USERNAME = 'tan'
process.env.LANDING_PASSWORD = 'test-only-password'
process.env.CORS_ORIGINS = 'https://localhost,capacitor://localhost'

const { app } = await import('./index.js')
const server = app.listen(0, '127.0.0.1')
await once(server, 'listening')
const address = server.address()
const baseUrl = `http://127.0.0.1:${address.port}`

after(async () => {
  await new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve())
  })
})

test('requires HTTP Basic authentication on the landing page', async () => {
  const response = await fetch(`${baseUrl}/`)
  assert.equal(response.status, 401)
  assert.match(response.headers.get('www-authenticate') ?? '', /^Basic realm=/)
})

test('accepts the configured landing credentials', async () => {
  const token = Buffer.from('tan:test-only-password').toString('base64')
  const response = await fetch(`${baseUrl}/`, {
    headers: { Authorization: `Basic ${token}` },
  })
  assert.equal(response.status, 200)
  assert.match(await response.text(), /APAG POS API is running/)
})

test('leaves the API health route available without landing credentials', async () => {
  const response = await fetch(`${baseUrl}/api/health`)
  assert.equal(response.status, 503)
  assert.deepEqual(await response.json(), { configured: false, online: false })
})

test('protects the superadmin dashboard and license management endpoints', async () => {
  const unauthorized = await fetch(`${baseUrl}/api/superadmin/licenses`)
  assert.equal(unauthorized.status, 401)

  const token = Buffer.from('tan:test-only-password').toString('base64')
  const dashboard = await fetch(`${baseUrl}/admin`, {
    headers: { Authorization: `Basic ${token}` },
  })
  assert.equal(dashboard.status, 200)
  assert.match(await dashboard.text(), /POS licenses/)

  const authorized = await fetch(`${baseUrl}/api/superadmin/licenses`, {
    headers: { Authorization: `Basic ${token}` },
  })
  assert.equal(authorized.status, 503)

  const unauthorizedDelete = await fetch(`${baseUrl}/api/superadmin/licenses/507f1f77bcf86cd799439011`, {
    method: 'DELETE',
  })
  assert.equal(unauthorizedDelete.status, 401)

  const authorizedDelete = await fetch(`${baseUrl}/api/superadmin/licenses/507f1f77bcf86cd799439011`, {
    method: 'DELETE',
    headers: { Authorization: `Basic ${token}` },
  })
  assert.equal(authorizedDelete.status, 503)
})

test('reports license service unavailable when MongoDB is not connected', async () => {
  const response = await fetch(`${baseUrl}/api/auth/accounts`)
  assert.equal(response.status, 503)
  const licenseStatus = await fetch(`${baseUrl}/api/license/status`)
  assert.equal(licenseStatus.status, 503)
})

test('allows license headers in Android WebView CORS preflight', async () => {
  const response = await fetch(`${baseUrl}/api/license/activate`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://localhost',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type,x-pos-device,x-pos-license',
    },
  })
  assert.equal(response.status, 204)
  assert.equal(response.headers.get('access-control-allow-origin'), 'https://localhost')
  assert.match(response.headers.get('access-control-allow-headers') ?? '', /X-Pos-License/i)
})
