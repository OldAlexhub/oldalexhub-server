import mongoose from 'mongoose'
import { config } from 'dotenv'
import { fileURLToPath } from 'node:url'
export const root = fileURLToPath(new URL('../', import.meta.url))
if (process.env.NODE_ENV !== 'test') config({ path: root + '.env', quiet: true })

export function databaseConfig(env: NodeJS.ProcessEnv) {
  const url = env.MONGO_URL?.trim()
  const uri = env.MONGODB_URI?.trim()
  const replicaSet = env.MONGODB_REPLICA_SET?.trim()
  const tlsCAFile = env.MONGODB_TLS_CA_FILE?.trim()
  if (url && uri && url !== uri) throw Error('Set only one MongoDB connection string')
  const local = !(uri || url)
  if (local && (env.NODE_ENV === 'production' || replicaSet || tlsCAFile))
    throw Error('Set MONGO_URL or MONGODB_URI for the MongoDB server')
  return {
    local,
    uri: uri || url || 'mongodb://127.0.0.1:27018/oah',
    options: {
      serverSelectionTimeoutMS: 30000,
      ...(replicaSet ? { replicaSet } : {}),
      ...(tlsCAFile ? { tls: true, tlsCAFile } : {}),
    },
  }
}

export async function connect(explicitUri?: string) {
  mongoose.set('strictQuery', 'throw')
  const { uri, options } = databaseConfig(explicitUri ? { MONGO_URL: explicitUri } : process.env)
  try {
    await mongoose.connect(uri, options)
    const hello = await mongoose.connection.db!.admin().command({ hello: 1 })
    if (!hello.isWritablePrimary) throw Error('No writable primary')
    console.log(hello.setName ? 'MongoDB replica set connected' : 'MongoDB connected')
  } catch {
    await mongoose.disconnect()
    throw Error(
      'MongoDB connection failed. Check the URI, credentials, member hostnames, replica set and TLS settings.',
    )
  }
}
