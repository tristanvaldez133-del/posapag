import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { once } from 'node:events'

process.env.NETLIFY = 'true'
process.env.API_ONLY = 'true'
process.env.LANDING_USERNAME = 'tan'
process.env.LANDING_PASSWORD = 'test-only-password'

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
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { configured: false, online: false })
})
