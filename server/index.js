import 'dotenv/config'
import { timingSafeEqual } from 'node:crypto'
import express from 'express'
import { MongoClient, ObjectId } from 'mongodb'
import { join } from 'node:path'
import { createSessionToken, hashPin, hashSessionToken, isValidLoginPin, isValidPin, isValidUsername, normalizeUsername, verifyPin } from './auth.js'
import { createLicenseCode, decryptLicenseCode, encryptLicenseCode, hashLicenseCode, isLicenseExpired, isValidDeviceId, isValidLicenseCode, parseLicenseSettings } from './license.js'

const app = express()
app.set('trust proxy', 1)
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
    response.set('Access-Control-Allow-Headers', 'Content-Type, X-Pos-Device, X-Pos-License')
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

function getLicenseCredentials(request) {
  return {
    deviceId: request.get('x-pos-device') ?? '',
    token: request.get('x-pos-license') ?? '',
  }
}

async function findLicenseForDevice(deviceId, token) {
  if (!collections || !isValidDeviceId(deviceId) || !token) return null
  return collections.licenses.findOne({
    activations: {
      $elemMatch: {
        deviceId,
        tokenHash: hashSessionToken(token),
      },
    },
  })
}

async function requirePosLicense(request, response, next) {
  if (!collections) return response.status(503).json({ error: 'License service is unavailable.' })
  const { deviceId, token } = getLicenseCredentials(request)
  try {
    const license = await findLicenseForDevice(deviceId, token)
    if (!license) return response.status(403).json({ error: 'Activate this POS with a valid license code.', licenseRequired: true })
    if (isLicenseExpired(license)) {
      return response.status(403).json({ error: 'This POS license has expired. Contact your administrator.', expired: true })
    }
    request.posLicense = license
    next()
  } catch (error) {
    console.error('POS license verification failed', error)
    response.status(500).json({ error: 'Could not verify the POS license.' })
  }
}

function requireSuperadmin(request, response, next) {
  return requireLandingLogin(request, response, next)
}

async function incrementFailedAttempts(attemptKey, maxAttempts) {
  const now = Date.now()
  const expiredWindow = {
    $lte: [{ $ifNull: ['$windowStartedAt', new Date(0)] }, new Date(now - failedLoginWindowMs)],
  }
  const attempt = await collections.loginAttempts.findOneAndUpdate(
    { _id: attemptKey },
    [
      {
        $set: {
          windowStartedAt: {
            $cond: [expiredWindow, new Date(now), '$windowStartedAt'],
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
      { $set: { expiresAt: { $add: ['$windowStartedAt', failedLoginWindowMs] } } },
    ],
    { upsert: true, returnDocument: 'after' },
  )
  if (!attempt || typeof attempt.failures !== 'number') {
    throw new Error('Could not read the recorded failed-attempt count.')
  }
  return attempt.failures > maxAttempts
}

function publicLicense(license) {
  return {
    id: String(license._id),
    name: license.name,
    activationLimit: license.activationLimit,
    activationCount: license.activations?.length ?? 0,
    expiresAt: license.expiresAt,
    active: license.active,
    codeSuffix: license.codeSuffix,
    codeAvailable: Boolean(license.encryptedCode),
    activations: (license.activations ?? []).map(({ deviceId, activatedAt, lastSeenAt }) => ({
      deviceId,
      activatedAt,
      lastSeenAt,
    })),
  }
}

app.get('/api/health', (_request, response) => {
  const configured = Boolean(collections)
  response.set('Cache-Control', 'no-store').status(configured ? 200 : 503)
    .json({ configured, online: configured })
})

app.post('/api/license/activate', async (request, response) => {
  if (!collections) return response.status(503).json({ error: 'License service is unavailable.' })
  const code = request.body?.code
  const deviceId = request.body?.deviceId
  if (!isValidLicenseCode(code) || !isValidDeviceId(deviceId)) {
    return response.status(400).json({ error: 'Enter a valid 10-character license code.' })
  }

  try {
    const attemptKey = hashSessionToken(`license:${request.ip}`)
    if (await incrementFailedAttempts(attemptKey, 10)) {
      return response.status(429).json({ error: 'Too many invalid license attempts. Try again in 15 minutes.' })
    }
    const codeHash = hashLicenseCode(code)
    const existingLicense = await collections.licenses.findOne({ codeHash })
    if (!existingLicense) return response.status(401).json({ error: 'License code is not valid.' })
    await collections.loginAttempts.deleteOne({ _id: attemptKey })
    if (isLicenseExpired(existingLicense)) {
      return response.status(403).json({ error: 'This POS license has expired.', expired: true })
    }

    const deviceToken = createSessionToken()
    const tokenHash = hashSessionToken(deviceToken)
    const now = new Date()
    const existingActivation = existingLicense.activations?.find((activation) => activation.deviceId === deviceId)
    if (existingActivation) {
      await collections.licenses.updateOne(
        { _id: existingLicense._id, 'activations.deviceId': deviceId },
        { $set: { 'activations.$.tokenHash': tokenHash, 'activations.$.lastSeenAt': now } },
      )
      response.set('Cache-Control', 'no-store').json({ deviceToken, expiresAt: existingLicense.expiresAt })
      return
    }

    const updatedLicense = await collections.licenses.findOneAndUpdate(
      {
        _id: existingLicense._id,
        active: true,
        expiresAt: { $gt: now },
        'activations.deviceId': { $ne: deviceId },
        $expr: {
          $lt: [
            { $size: { $ifNull: ['$activations', []] } },
            '$activationLimit',
          ],
        },
      },
      {
        $push: {
          activations: { deviceId, tokenHash, activatedAt: now, lastSeenAt: now },
        },
      },
      { returnDocument: 'after' },
    )
    if (!updatedLicense) {
      return response.status(409).json({ error: 'This license has reached its activation limit or is no longer active.' })
    }
    response.set('Cache-Control', 'no-store').json({ deviceToken, expiresAt: updatedLicense.expiresAt })
  } catch (error) {
    console.error('POS activation failed', error)
    response.status(500).json({ error: 'Could not activate this POS.' })
  }
})

app.get('/api/license/status', async (request, response) => {
  if (!collections) return response.status(503).json({ error: 'License service is unavailable.' })
  try {
    const { deviceId, token } = getLicenseCredentials(request)
    const license = await findLicenseForDevice(deviceId, token)
    if (!license) return response.status(403).json({ error: 'This POS activation is not recognized.', licenseRequired: true })
    if (isLicenseExpired(license)) {
      return response.status(403).json({
        error: 'This POS license has expired. Contact your administrator.',
        expired: true,
        expiresAt: license.expiresAt,
      })
    }
    await collections.licenses.updateOne(
      { _id: license._id, 'activations.deviceId': deviceId },
      { $set: { 'activations.$.lastSeenAt': new Date() } },
    )
    response.set('Cache-Control', 'no-store').json({ active: true, expiresAt: license.expiresAt })
  } catch (error) {
    console.error('POS license status check failed', error)
    response.status(500).json({ error: 'Could not check the POS license.' })
  }
})

if (process.env.API_ONLY === 'true') {
  app.get('/admin', requireSuperadmin, (_request, response) => {
    response.set('Cache-Control', 'no-store')
    response.sendFile(join(process.cwd(), 'api-public', 'admin.html'))
  })
}

app.get('/api/superadmin/licenses', requireSuperadmin, async (_request, response) => {
  if (!collections) return response.status(503).json({ error: 'License service is unavailable.' })
  try {
    const licenses = await collections.licenses.find({}).sort({ createdAt: -1 }).toArray()
    const adminLicenses = licenses.map((license) => {
      let code = null
      if (license.encryptedCode && process.env.LICENSE_ENCRYPTION_KEY) {
        try {
          code = decryptLicenseCode(license.encryptedCode, process.env.LICENSE_ENCRYPTION_KEY)
        } catch (error) {
          console.error('Could not decrypt a stored POS license code', error)
        }
      }
      return { ...publicLicense(license), code }
    })
    response.set('Cache-Control', 'no-store').json({ licenses: adminLicenses })
  } catch (error) {
    console.error('License list failed', error)
    response.status(500).json({ error: 'Could not load POS licenses.' })
  }
})

app.post('/api/superadmin/licenses', requireSuperadmin, async (request, response) => {
  if (!collections) return response.status(503).json({ error: 'License service is unavailable.' })
  let settings
  try {
    settings = parseLicenseSettings(request.body)
  } catch (error) {
    return response.status(400).json({ error: error.message })
  }

  const code = createLicenseCode()
  let encryptedCode
  try {
    encryptedCode = encryptLicenseCode(code, process.env.LICENSE_ENCRYPTION_KEY)
  } catch (error) {
    return response.status(503).json({ error: error.message })
  }
  const license = {
    codeHash: hashLicenseCode(code),
    encryptedCode,
    codeSuffix: code.slice(-4),
    name: settings.name,
    activationLimit: settings.activationLimit,
    expiresAt: settings.expiresAt,
    active: true,
    activations: [],
    createdAt: new Date(),
    updatedAt: new Date(),
  }
  try {
    const result = await collections.licenses.insertOne(license)
    response.status(201).json({ license: publicLicense({ ...license, _id: result.insertedId }), code })
  } catch (error) {
    console.error('License creation failed', error)
    response.status(500).json({ error: 'Could not create the POS license.' })
  }
})

app.patch('/api/superadmin/licenses/:id', requireSuperadmin, async (request, response) => {
  if (!collections) return response.status(503).json({ error: 'License service is unavailable.' })
  if (!ObjectId.isValid(request.params.id)) return response.status(400).json({ error: 'Invalid POS license.' })
  const updates = {}
  if (request.body?.expiresAt !== undefined) {
    const expiresAt = new Date(request.body.expiresAt)
    if (!Number.isFinite(expiresAt.getTime())) return response.status(400).json({ error: 'Enter a valid expiry date and time.' })
    updates.expiresAt = expiresAt
  }
  if (request.body?.active !== undefined) {
    if (typeof request.body.active !== 'boolean') return response.status(400).json({ error: 'Active must be true or false.' })
    updates.active = request.body.active
  }
  if (!Object.keys(updates).length) return response.status(400).json({ error: 'Provide an expiry date or active state to update.' })
  updates.updatedAt = new Date()

  try {
    const license = await collections.licenses.findOneAndUpdate(
      { _id: new ObjectId(request.params.id) },
      { $set: updates },
      { returnDocument: 'after' },
    )
    if (!license) return response.status(404).json({ error: 'POS license not found.' })
    response.json({ license: publicLicense(license) })
  } catch (error) {
    console.error('License update failed', error)
    response.status(500).json({ error: 'Could not update the POS license.' })
  }
})

app.delete('/api/superadmin/licenses/:id', requireSuperadmin, async (request, response) => {
  if (!collections) return response.status(503).json({ error: 'License service is unavailable.' })
  if (!ObjectId.isValid(request.params.id)) return response.status(400).json({ error: 'Invalid POS license.' })

  try {
    const id = new ObjectId(request.params.id)
    const result = await collections.licenses.deleteOne({
      _id: id,
      expiresAt: { $lte: new Date() },
    })
    if (result.deletedCount) return response.json({ deleted: true })

    const license = await collections.licenses.findOne({ _id: id }, { projection: { _id: 1 } })
    if (!license) return response.status(404).json({ error: 'POS license not found.' })
    return response.status(409).json({ error: 'Only expired POS licenses can be deleted.' })
  } catch (error) {
    console.error('Expired license deletion failed', error)
    response.status(500).json({ error: 'Could not delete the expired POS license.' })
  }
})

app.get('/api/auth/accounts', requirePosLicense, async (_request, response) => {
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

app.post('/api/auth/login', requirePosLicense, async (request, response) => {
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
    const attemptKey = hashSessionToken(`${request.ip}:${username}`)
    if (await incrementFailedAttempts(attemptKey, 5)) {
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

app.get('/api/auth/me', requirePosLicense, requireAuth, (request, response) => {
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

app.get('/api/auth/staff', requirePosLicense, requireAuth, async (_request, response) => {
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

app.post('/api/auth/staff', requirePosLicense, requireAuth, requireAdmin, async (request, response) => {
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

app.delete('/api/auth/staff/:id', requirePosLicense, requireAuth, requireAdmin, async (request, response) => {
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

app.get('/api/sync', requirePosLicense, requireAuth, async (_request, response) => {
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

app.post('/api/sync', requirePosLicense, requireAuth, async (request, response) => {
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
    const licenses = database.collection('licenses')
    await users.createIndex({ username: 1 }, { unique: true })
    await sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
    await loginAttempts.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
    await licenses.createIndex({ codeHash: 1 }, { unique: true })
    collections = {
      products: database.collection('products'),
      transactions: database.collection('transactions'),
      users,
      sessions,
      loginAttempts,
      licenses,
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