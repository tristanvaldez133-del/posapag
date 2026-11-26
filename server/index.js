import 'dotenv/config'
import { timingSafeEqual } from 'node:crypto'
import express from 'express'
import { MongoClient, ObjectId } from 'mongodb'
import { join } from 'node:path'
import { createSessionToken, hashPin, hashSessionToken, isValidLoginPin, isValidPin, isValidUsername, normalizeUsername, verifyPin } from './auth.js'

const app = express()
const port = Number(process.env.PORT ?? 3000)
const mongoUri = process.env.MONGODB_URI
const databaseName = process.env.MONGODB_DATABASE ?? 'bulaluhan_pos'
const client = mongoUri ? new MongoClient(mongoUri) : null
const sessionLifetimeMs = 12 * 60 * 60 * 1000
const failedLoginWindowMs = 15 * 60 * 1000
let collections

app.use((request, _response, next) => {
  const functionPrefix = '/.netlify/functions/api'
  if (request.url.startsWith(`${functionPrefix}/api/`)) {
    request.url = request.url.slice(functionPrefix.length)
  }
  next()
})
app.use(express.json({ limit: '12mb' }))
app.use((request, response, next) => {
  const origin = request.get('origin')
  const allowedOrigins = (process.env.CORS_ORIGINS ?? '').split(',').map((value) => value.trim()).filter(Boolean)

  if (origin && allowedOrigins.includes(origin)) {
    response.set('Access-Control-Allow-Origin', origin)
    response.set('Access-Control-Allow-Credentials', 'true')
    response.set('Vary', 'Origin')
  }
  if (request.method === 'OPTIONS') {
    response.set('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS')
    response.set('Access-Control-Allow-Headers', 'Content-Type')
    return response.sendStatus(204)
  }
  next()
})

function getSessionToken(request) {
  const cookies = request.headers.cookie?.split(';') ?? []
  const sessionCookie = cookies.map((cookie) => cookie.trim()).find((cookie) => cookie.startsWith('apag_session='))
  return sessionCookie?.slice('apag_session='.length) || null
}

function setSessionCookie(response, token) {
  const production = process.env.NODE_ENV === 'production' || process.env.NETLIFY === 'true'
  const secure = production ? '; Secure' : ''
  const sameSite = production ? 'None' : 'Strict'
  response.append('Set-Cookie', `apag_session=${token}; HttpOnly; SameSite=${sameSite}; Path=/; Max-Age=${sessionLifetimeMs / 1000}${secure}`)
}

function clearSessionCookie(response) {
  const production = process.env.NODE_ENV === 'production' || process.env.NETLIFY === 'true'
  const secure = production ? '; Secure' : ''
  const sameSite = production ? 'None' : 'Strict'
  response.append('Set-Cookie', `apag_session=; HttpOnly; SameSite=${sameSite}; Path=/; Max-Age=0${secure}`)
}

function publicUser(user) {
  return { id: String(user._id), username: user.username, displayName: user.displayName, role: user.role }
}

async function requireAuth(request, response, next) {
  if (!collections) return response.status(503).json({ error: 'Authentication service is unavailable.' })
  const token = getSessionToken(request)
  if (!token) return response.status(401).json({ error: 'Sign in to continue.' })

  try {
    const session = await collections.sessions.findOne({
      _id: hashSessionToken(token),
      expiresAt: { $gt: new Date() },
    })
    if (!session) return response.status(401).json({ error: 'Your session has expired. Sign in again.' })
    const user = await collections.users.findOne({ _id: session.userId, active: true })
    if (!user || !['admin', 'staff'].includes(user.role)) {
      await collections.sessions.deleteOne({ _id: session._id })
      return response.status(401).json({ error: 'Your account is unavailable.' })
    }

    request.authUser = publicUser(user)
    request.sessionId = session._id
    next()
  } catch (error) {
    console.error('Authentication session lookup failed', error)
    response.status(500).json({ error: 'Could not verify the sign-in session.' })
  }
}

function requireAdmin(request, response, next) {
  if (request.authUser?.role !== 'admin') return response.status(403).json({ error: 'Administrator access is required.' })
  next()
}

function challengeLandingLogin(response) {
  response.set('WWW-Authenticate', 'Basic realm="APAG POS", charset="UTF-8"')
  return response.status(401).type('text/plain').send('Authentication required.')
}

function matchesSecret(value, expected) {
  const valueBytes = Buffer.from(value)
  const expectedBytes = Buffer.from(expected)
  return valueBytes.length === expectedBytes.length && timingSafeEqual(valueBytes, expectedBytes)
}

function requireLandingLogin(request, response, next) {
  const expectedUsername = process.env.LANDING_USERNAME
  const expectedPassword = process.env.LANDING_PASSWORD
  if (!expectedUsername || !expectedPassword) {
    return response.status(503).type('text/plain').send('Homepage login is not configured.')
  }

  const authorization = request.get('authorization') ?? ''
  const match = /^Basic\s+([A-Za-z0-9+/]+={0,2})$/i.exec(authorization)
  if (!match) return challengeLandingLogin(response)

  const credentials = Buffer.from(match[1], 'base64').toString('utf8')
  const separator = credentials.indexOf(':')
  if (separator < 0) return challengeLandingLogin(response)

  const username = credentials.slice(0, separator)
  const password = credentials.slice(separator + 1)
  if (!matchesSecret(username, expectedUsername) || !matchesSecret(password, expectedPassword)) {
    return challengeLandingLogin(response)
  }
  next()
}

app.get('/api/health', (_request, response) => {
  response.json({ configured: Boolean(collections), online: Boolean(collections) })
})

app.get('/api/auth/accounts', async (_request, response) => {
  if (!collections) return response.status(503).json({ error: 'Authentication service is unavailable.' })
  try {
    const accounts = await collections.users.find(
      { active: true, role: { $in: ['admin', 'staff'] } },
      { projection: { _id: 0, username: 1 } },
    ).sort({ username: 1 }).toArray()
    response.set('Cache-Control', 'no-store').json({ accounts })
  } catch (error) {
    console.error('Login username list failed', error)
    response.status(500).json({ error: 'Could not load login usernames.' })
  }
})

if (process.env.API_ONLY === 'true') {
  app.get('/', requireLandingLogin, (_request, response) => {
    response.set('Cache-Control', 'no-store')
    response.type('text/plain').send('APAG POS API is running. Use the Android app.')
  })
}

app.post('/api/auth/login', async (request, response) => {
  if (!collections) return response.status(503).json({ error: 'Authentication service is unavailable.' })
  const inputUsername = request.body?.username
  const pin = request.body?.pin
  if (typeof inputUsername !== 'string' || typeof pin !== 'string') {
    return response.status(400).json({ error: 'Enter your username and PIN.' })
  }

  const username = normalizeUsername(inputUsername)
  if (!isValidUsername(username) || !isValidLoginPin(pin)) {
    return response.status(400).json({ error: 'Enter a valid username and PIN.' })
  }

  try {
    const now = Date.now()
    const attemptKey = hashSessionToken(`${request.ip}:${username}`)
    const expiredWindow = {
      $lte: [{ $ifNull: ['$windowStartedAt', new Date(0)] }, new Date(now - failedLoginWindowMs)],
    }
    const attempt = await collections.loginAttempts.findOneAndUpdate(
      { _id: attemptKey },
      [
        {
          $set: {
            windowStartedAt: {
              $cond: [
                expiredWindow,
                new Date(now),
                '$windowStartedAt',
              ],
            },
            failures: {
              $cond: [
                expiredWindow,
                1,
                { $add: [{ $ifNull: ['$failures', 0] }, 1] },
              ],
            },
          },
        },
        {
          $set: {
            blockedUntil: {
              $cond: [
                { $gte: ['$failures', 5] },
                { $add: ['$windowStartedAt', failedLoginWindowMs] },
                null,
              ],
            },
            expiresAt: { $add: ['$windowStartedAt', failedLoginWindowMs] },
          },
        },
      ],
      { upsert: true, returnDocument: 'after' },
    )
    if (!attempt || typeof attempt.failures !== 'number') {
      throw new Error('Could not read the recorded sign-in attempt count.')
    }
    if (attempt.failures > 5) {
      return response.status(429).json({ error: 'Too many failed sign-in attempts. Try again in 15 minutes.' })
    }

    const user = await collections.users.findOne({ username, active: true })
    const pinIsValid = user && typeof user.pinHash === 'string' && await verifyPin(pin, user.pinHash)
    if (!pinIsValid) {
      return response.status(401).json({ error: 'Invalid username or PIN.' })
    }

    await collections.loginAttempts.deleteOne({ _id: attemptKey })
    const token = createSessionToken()
    const expiresAt = new Date(Date.now() + sessionLifetimeMs)
    await collections.sessions.insertOne({
      _id: hashSessionToken(token),
      userId: user._id,
      expiresAt,
      createdAt: new Date(),
    })
    setSessionCookie(response, token)
    response.json({ user: publicUser(user) })
  } catch (error) {
    console.error('Sign-in failed', error)
    response.status(500).json({ error: 'Could not sign in. Try again.' })
  }
})

app.get('/api/auth/me', requireAuth, (request, response) => {
  response.json({ user: request.authUser })
})

app.post('/api/auth/logout', async (request, response) => {
  const token = getSessionToken(request)
  try {
    if (collections && token) await collections.sessions.deleteOne({ _id: hashSessionToken(token) })
    clearSessionCookie(response)
    response.json({ ok: true })
  } catch (error) {
    console.error('Sign-out failed', error)
    response.status(500).json({ error: 'Could not end the sign-in session.' })
  }
})

app.get('/api/auth/staff', requireAuth, async (_request, response) => {
  if (!collections) return response.status(503).json({ error: 'Staff accounts are unavailable.' })
  try {
    const staff = await collections.users.find(
      { role: 'staff', active: true },
      { projection: { username: 1, displayName: 1, role: 1 } },
    ).toArray()
    response.json({ staff: staff.map(publicUser) })
  } catch (error) {
    console.error('Staff account read failed', error)
    response.status(500).json({ error: 'Could not load staff accounts.' })
  }
})

app.post('/api/auth/staff', requireAuth, requireAdmin, async (request, response) => {
  const displayName = typeof request.body?.displayName === 'string' ? request.body.displayName.trim() : ''
  const username = typeof request.body?.username === 'string' ? normalizeUsername(request.body.username) : ''
  const pin = request.body?.pin
  if (!displayName || displayName.length > 60 || !isValidUsername(username) || typeof pin !== 'string' || !isValidPin(pin)) {
    return response.status(400).json({ error: 'Enter a name, a 3-30 character username, and a 4-digit PIN.' })
  }

  try {
    const user = {
      username,
      displayName,
      role: 'staff',
      pinHash: await hashPin(pin),
      active: true,
      createdAt: new Date(),
    }
    const result = await collections.users.insertOne(user)
    response.status(201).json({ staff: publicUser({ ...user, _id: result.insertedId }) })
  } catch (error) {
    if (error?.code === 11000) return response.status(409).json({ error: 'That username is already in use.' })
    console.error('Staff account creation failed', error)
    response.status(500).json({ error: 'Could not create the staff account.' })
  }
})

app.delete('/api/auth/staff/:id', requireAuth, requireAdmin, async (request, response) => {
  if (!ObjectId.isValid(request.params.id)) return response.status(400).json({ error: 'Invalid staff account.' })
  const userId = new ObjectId(request.params.id)
  try {
    const result = await collections.users.deleteOne({ _id: userId, role: 'staff' })
    if (!result.deletedCount) return response.status(404).json({ error: 'Staff account not found.' })
    await collections.sessions.deleteMany({ userId })
    response.json({ ok: true })
  } catch (error) {
    console.error('Staff account removal failed', error)
    response.status(500).json({ error: 'Could not remove the staff account.' })
  }
})

app.get('/api/sync', requireAuth, async (_request, response) => {
  if (!collections) return response.status(503).json({ error: 'Cloud database is not configured.' })
  try {
    const [products, transactions] = await Promise.all([
      collections.products.find({}, { projection: { _id: 0 } }).toArray(),
      collections.transactions.find({}, { projection: { _id: 0 } }).toArray(),
    ])
    response.json({ products, transactions })
  } catch (error) {
    console.error('Cloud read failed', error)
    response.status(500).json({ error: 'Could not read cloud data.' })
  }
})

app.post('/api/sync', requireAuth, async (request, response) => {
  if (!collections) return response.status(503).json({ error: 'Cloud database is not configured.' })
  const { changes } = request.body ?? {}
  if (!Array.isArray(changes) || changes.length > 500) {
    return response.status(400).json({ error: 'Expected up to 500 pending changes.' })
  }
  if (request.authUser.role === 'staff' && changes.some((change) => change.store === 'products')) {
    return response.status(403).json({ error: 'Staff accounts cannot change products.' })
  }

  try {
    for (const change of changes) {
      if (!['products', 'transactions'].includes(change.store) || (typeof change.id !== 'string' && typeof change.id !== 'number')) {
        return response.status(400).json({ error: 'Invalid change record.' })
      }
      const collection = collections[change.store]
      if (change.type === 'delete') {
        await collection.deleteOne({ _id: change.id })
      } else if (change.type === 'put' && change.record && change.record.id === change.id) {
        const record = { ...change.record, _id: change.id }
        if (change.store === 'products' && !record.image) {
          const existing = await collection.findOne({ _id: change.id }, { projection: { image: 1 } })
          if (existing?.image) record.image = existing.image
        }
        await collection.replaceOne({ _id: change.id }, record, { upsert: true })
      } else {
        return response.status(400).json({ error: 'Invalid change operation.' })
      }
    }
    response.json({ accepted: changes.length })
  } catch (error) {
    console.error('Cloud sync failed', error)
    response.status(500).json({ error: 'Cloud sync failed. Changes remain saved on this device.' })
  }
})

let databaseInitialization

async function connectDatabase() {
  if (!client) {
    console.warn('MONGODB_URI is not set. Authentication and cloud sync are unavailable; sign-in is disabled.')
    return
  }

  try {
    await client.connect()
    const database = client.db(databaseName)
    const users = database.collection('users')
    const sessions = database.collection('sessions')
    const loginAttempts = database.collection('loginAttempts')
    await users.createIndex({ username: 1 }, { unique: true })
    await sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
    await loginAttempts.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
    collections = {
      products: database.collection('products'),
      transactions: database.collection('transactions'),
      users,
      sessions,
      loginAttempts,
    }
    console.log(`MongoDB connected: ${databaseName}`)
  } catch (error) {
    console.error('MongoDB connection failed. The POS will remain available for local development.', error)
  }
}

function initializeDatabase() {
  if (!databaseInitialization) databaseInitialization = connectDatabase()
  return databaseInitialization
}

if (process.env.NODE_ENV === 'production' && !process.env.NETLIFY && process.env.API_ONLY !== 'true') {
  const distPath = join(process.cwd(), 'dist')
  app.use(express.static(distPath))
  app.use((_request, response) => response.sendFile(join(distPath, 'index.html')))
}

export { app, initializeDatabase }

if (!process.env.NETLIFY) {
  void initializeDatabase().then(() => {
    app.listen(port, () => console.log(`Bulaluhan API listening on http://localhost:${port}`))
  })
}