import { model } from './base'
export const Attachment = model('Attachments', {
  name: String,
  kind: String,
  shared: Boolean,
  lead: String,
  bytes: { type: Buffer, select: false },
})
