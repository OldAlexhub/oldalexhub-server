import { connect } from '../db/connect'
import { initialize } from '../models/index'
import '../app'
import mongoose from 'mongoose'
await connect()
try {
  await initialize()
  console.log('Initialized indexes, role definitions and pricing policy.')
} finally {
  await mongoose.disconnect()
}
