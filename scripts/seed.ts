import { connect } from '../db/connect'
import { initialize, Organization } from '../models/index'
import mongoose from 'mongoose'
if (process.env.NODE_ENV === 'production') throw Error('Development only')
await connect('mongodb://127.0.0.1:27018/oah_demo')
await initialize()
await Organization.updateOne(
  { name: 'Local demo organization' },
  { $setOnInsert: { createdBy: 'seed' } },
  { upsert: true },
)
await mongoose.disconnect()
