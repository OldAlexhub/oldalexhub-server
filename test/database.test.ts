import { expect, it } from 'vitest'
import { MongoMemoryReplSet } from 'mongodb-memory-server-core'
import mongoose from 'mongoose'
import { databaseConfig, connect } from '../db/connect'

it('uses local MongoDB only for unconfigured development', () => {
  const url = 'mongodb://one:27017,two:27017/oah?replicaSet=rs0'
  expect(databaseConfig({}).local).toBe(true)
  expect(databaseConfig({ NODE_ENV: 'production', MONGO_URL: url }).uri).toBe(url)
  expect(databaseConfig({ MONGODB_URI: url }).local).toBe(false)
  expect(
    databaseConfig({ MONGO_URL: url, MONGODB_REPLICA_SET: 'rs0', MONGODB_TLS_CA_FILE: 'ca.pem' })
      .options,
  ).toMatchObject({ replicaSet: 'rs0', tls: true, tlsCAFile: 'ca.pem' })
  expect(() => databaseConfig({ NODE_ENV: 'production' })).toThrow()
  expect(() => databaseConfig({ MONGODB_REPLICA_SET: 'rs0' })).toThrow()
  expect(() => databaseConfig({ MONGO_URL: url, MONGODB_URI: 'different' })).toThrow()
})

it('discovers a writable replica primary and reads back a majority write', async () => {
  const set = await MongoMemoryReplSet.create({
    binary: { version: '8.0.16' },
    replSet: { count: 1, name: 'nexusTest' },
  })
  try {
    await connect(set.getUri('oah'))
    const db = mongoose.connection.db!
    expect((await db.admin().command({ hello: 1 })).setName).toBe('nexusTest')
    await db.collection('probe').insertOne({ ready: true }, { writeConcern: { w: 'majority' } })
    expect(await db.collection('probe').findOne({ ready: true })).toBeTruthy()
  } finally {
    await mongoose.disconnect()
    await set.stop()
  }
}, 120000)
