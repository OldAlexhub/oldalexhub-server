import { model, unique } from './base'
export const Role = model('Roles', { name: unique, permissions: [String] })
export const User = model('Users', {
  // The environment-managed account is the only user without an email address.
  email: {
    type: String,
    unique: true,
    required: function (this: { environmentAdmin?: boolean }) {
      return !this.environmentAdmin
    },
  },
  environmentAdmin: Boolean,
  username: String,
  name: String,
  role: { type: String, enum: ['admin', 'staff', 'client'], required: true },
  password: String,
  disabled: Boolean,
  mfa: String,
  reset: String,
  resetUntil: Date,
})
export const Session = model('Sessions', {
  token: unique,
  csrf: String,
  user: { type: String, index: true },
  expires: { type: Date, expires: 0 },
})
export const Audit = model('AuditLogs', { action: String, target: String, detail: String }, [
  { target: 1, createdAt: -1 },
])
