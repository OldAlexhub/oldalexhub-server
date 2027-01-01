import { model } from './base'
export const Config = model(
  'PricingConfigurations',
  { version: { type: Number, unique: true }, policy: Object, state: String, effective: Date },
  [{ state: 1, effective: -1 }],
)
export const Scenario = model('PricingScenarios', {
  name: String,
  scope: String,
  version: Number,
  snapshot: Object,
  policy: Object,
  research: String,
})
export const Override = model('PricingOverrides', { scenario: String, reason: String })
export const Research = model('ResearchEngagements', {
  name: String,
  progress: String,
  paid: Number,
  paidOn: Date,
  shared: Boolean,
})
export const Proposal = model('Proposals', {
  number: { type: String, unique: true },
  status: String,
  scenario: String,
  revision: Number,
  content: Object,
  link: { type: String, index: true },
  expires: Date,
  credit: { type: String, unique: true, sparse: true },
  decision: Object,
  privateReason: String,
})
export const Version = model('ProposalVersions', {
  proposal: { type: String, index: true },
  revision: Number,
  snapshot: Object,
})
