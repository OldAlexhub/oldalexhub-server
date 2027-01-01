import { MongoMemoryServer } from 'mongodb-memory-server-core'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { databaseConfig } from '../db/connect'
if (!databaseConfig(process.env).local) {
  console.log('Using configured MongoDB. Skipping local database startup.')
  process.exit(0)
}
const dbPath = resolve(process.env.LOCALAPPDATA || '.local', 'OldAlexHub', 'mongo')
mkdirSync(dbPath, { recursive: true })
const db = await MongoMemoryServer.create({
  binary: { version: '8.0.16' },
  instance: {
    port: 27018,
    portGeneration: false,
    storageEngine: 'wiredTiger',
    dbPath,
    ip: '127.0.0.1',
  },
})
console.log('Development MongoDB ready', db.getUri())
for (const event of ['SIGINT', 'SIGTERM'])
  process.on(event, async () => {
    await db.stop({ doCleanup: false })
    process.exit()
  })
