import serverless from 'serverless-http'
import { app, initializeDatabase } from '../../server/index.js'

const handleRequest = serverless(app)

export async function handler(event, context) {
  await initializeDatabase()
  return handleRequest(event, context)
}
