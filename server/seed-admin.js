import 'dotenv/config'
import { MongoClient } from 'mongodb'
import { hashPin, isValidPin, isValidUsername, normalizeUsername } from './auth.js'

const mongoUri = process.env.MONGODB_URI
const username = normalizeUsername(process.env.ADMIN_USERNAME ?? '')
const pin = process.env.ADMIN_PIN ?? ''
const displayName = (process.env.ADMIN_DISPLAY_NAME ?? 'Administrator').trim()
const resetExistingPin = process.env.ADMIN_RESET_PIN === 'true'

if (!mongoUri) {
  console.error('MONGODB_URI is required to seed the administrator account.')
  process.exitCode = 1
} else if (!isValidUsername(username)) {
  console.error('ADMIN_USERNAME must be 3-30 characters: letters, numbers, dot, underscore, or hyphen.')
  process.exitCode = 1
} else if (!isValidPin(pin)) {
  console.error('ADMIN_PIN must contain exactly 4 digits.')
  process.exitCode = 1
} else if (!displayName || displayName.length > 60) {
  console.error('ADMIN_DISPLAY_NAME must contain 1-60 characters.')
  process.exitCode = 1
} else {
  const client = new MongoClient(mongoUri)
  try {
    await client.connect()
    const database = client.db(process.env.MONGODB_DATABASE ?? 'bulaluhan_pos')
    const users = database.collection('users')
    await users.createIndex({ username: 1 }, { unique: true })

    const existingUser = await users.findOne({ username })
    if (existingUser) {
      if (existingUser.role !== 'admin') throw new Error(`The account named "${username}" is not an administrator.`)
      if (!resetExistingPin) throw new Error(`An account named "${username}" already exists. Set ADMIN_RESET_PIN=true to reset its PIN.`)
      const result = await users.updateOne(
        { _id: existingUser._id, role: 'admin', active: true },
        { $set: { pinHash: await hashPin(pin), updatedAt: new Date() } },
      )
      if (!result.matchedCount) throw new Error('The active administrator account could not be reset.')
      await database.collection('sessions').deleteMany({ userId: existingUser._id })
      console.log(`Reset administrator PIN for "${username}".`)
    } else {
      if (resetExistingPin) throw new Error(`No existing administrator named "${username}" was found to reset.`)

      await users.insertOne({
        username,
        displayName,
        role: 'admin',
        pinHash: await hashPin(pin),
        active: true,
        createdAt: new Date(),
      })
      console.log(`Created administrator account "${username}".`)
    }
  } catch (error) {
    console.error('Could not seed the administrator account.', error instanceof Error ? error.message : error)
    process.exitCode = 1
  } finally {
    await client.close()
  }
}
