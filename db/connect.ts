import mongoose from 'mongoose'
import { config } from 'dotenv'
import { fileURLToPath } from 'node:url'
export const root = fileURLToPath(new URL('../', import.meta.url))
if (process.env.NODE_ENV !== 'test') config({ path: root + '.env', quiet: true })
export async function connect(uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27018/oah') {
  mongoose.set('strictQuery', 'throw')
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 90000 })
}
