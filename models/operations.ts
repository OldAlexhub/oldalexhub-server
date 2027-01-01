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
      },
      [{ org: 1, shared: 1 }],
    ),
  ]),
)
