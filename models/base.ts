import mongoose, { Schema } from 'mongoose'
const common = { createdBy: String, updatedBy: String, org: { type: String, index: true } }
export function model(
  name: string,
  fields: Record<string, any>,
  indexes: Record<string, 1 | -1>[] = [],
) {
  const schema = new Schema<any>(
    { ...common, ...fields },
    { timestamps: true, strict: 'throw', versionKey: false },
  )
  schema.index({ org: 1, createdAt: -1 })
  for (const index of indexes) schema.index(index)
  return mongoose.model<any>(name, schema, name)
}
export const unique = { type: String, unique: true, required: true }
