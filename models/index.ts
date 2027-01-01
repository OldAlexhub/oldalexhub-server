import mongoose from 'mongoose'
import { Role, Audit } from './auth'
import { Config } from './pricing'
export * from './auth'
export * from './crm'
export { Config } from './pricing'
export const audit = (actor: string, action: string, target: string, detail = '') =>
  Audit.create({ createdBy: actor, action, target, detail })
export async function initialize() {
  const { defaults } = await import('../services/pricingEngine')
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()))
  for (const [name, permissions] of Object.entries({
    admin: ['crm', 'operations', 'pricing', 'publishing', 'users', 'approval'],
    staff: ['crm', 'operations'],
    client: ['portal'],
  })) {
    await Role.updateOne(
      { name },
      { $set: { permissions }, $setOnInsert: { createdBy: 'system' } },
      { upsert: true },
    )
  }
  await Config.updateOne(
    { version: 1 },
    {
      $setOnInsert: {
        version: 1,
        policy: defaults,
        state: 'Published',
        effective: new Date(0),
        createdBy: 'system',
      },
    },
    { upsert: true },
  )
}
export const current = () =>
  Config.findOne({ state: 'Published', effective: { $lte: new Date() } })
    .sort({ effective: -1, version: -1 })
    .orFail()
