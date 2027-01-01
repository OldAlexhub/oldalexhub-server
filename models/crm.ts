import { Schema } from 'mongoose'
import { model, unique } from './base'
export const Organization = model(
  'Organizations',
  { name: { type: String, required: true }, archived: Boolean },
  [{ name: 1 }],
)
export const Lead = model(
  'Leads',
  {
    fingerprint: unique,
    inquiry: Object,
    hasDiscovery: Boolean,
    discoveryKey: { type: String, select: false, index: true },
    discoveryExpiry: Date,
    name: String,
    email: String,
    company: String,
    stage: String,
    assigned: String,
    followUp: String,
    tags: String,
    value: Number,
    history: [Schema.Types.Mixed],
    archived: Boolean,
  },
  [{ stage: 1, createdAt: -1 }, { email: 1 }],
)
export const Discovery = model('DiscoverySubmissions', {
  lead: unique,
  answers: Object,
  classification: Object,
})
export const Contact = model(
  'Contacts',
  { name: String, email: String, phone: String, title: String },
  [{ email: 1 }],
)
export const Activity = model('Activities', {
  lead: { type: String, index: true },
  kind: String,
  body: String,
})
export const Notification = model('Notifications', {
  to: String,
  subject: String,
  status: String,
  providerId: String,
  dedupe: { type: String, unique: true, sparse: true },
  payload: { type: Object, select: false },
  attempts: Number,
  lockedUntil: Date,
  lead: String,
})
