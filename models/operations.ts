import { model } from './base'
import { modules } from '../shared/operations'
export const records = Object.fromEntries(
  Object.keys(modules).map((k) => [
    k,
    model(
      k.replaceAll(' ', ''),
      {
        name: String,
        description: String,
        internal: String,
        shared: Boolean,
        fields: Object,
        archived: Boolean,
        revision: Number,
        key: { type: String, unique: true, sparse: true },
        number: { type: String, unique: true, sparse: true },
        billing: Object,
      },
      [{ org: 1, shared: 1 }],
    ),
  ]),
)
export const Control = model('CommercialControls', {
  key: { type: String, unique: true },
  value: Object,
  sequence: Number,
  locked: Date,
  lease: String,
  done: Boolean,
})
export const StripeEvent = model('StripeEvents', {
  event: { type: String, unique: true },
  kind: String,
  state: String,
  resource: String,
})
