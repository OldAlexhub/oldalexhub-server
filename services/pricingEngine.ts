import { Decimal as D } from 'decimal.js'
import { offeringSchema } from './offering'
import { z } from 'zod'
const amount = z.number().min(0).max(100_000_000).multipleOf(0.01)
const rate = z.number().positive().max(100)
const margin = z.number().min(0).max(0.95)
const vector = (len: number) => z.array(rate).length(len)
const ordered = (v: number[]) => v.every((n, i) => i === 0 || n > v[i - 1])
export const dimensions = ['revenue', 'employees', 'users', 'locations'] as const
export const complexity = [
  'Modules',
  'Integrations',
  'Database',
  'Migration',
  'Automation',
  'AI',
  'Security',
  'Reporting',
  'Roles',
  'Availability',
  'Regulatory',
  'Deployment',
]
export const disciplines = [
  'Discovery',
  'Business analysis',
  'Project management',
  'UI/UX',
  'Frontend',
  'Backend',
  'Database',
  'Data science',
  'AI engineering',
  'DevOps',
  'Testing',
  'Documentation',
  'Training',
  'Deployment',
  'Warranty reserve',
]
export const tiers = ['Micro', 'Small', 'Growing', 'Medium', 'Large', 'Enterprise']
export const expenses = ['Direct', 'Infrastructure', 'Contractors', 'Overhead', 'Contingency']
export const monthly = [
  'Server',
  'Database',
  'Storage',
  'Transfer',
  'Backups',
  'Monitoring',
  'Third-party services',
  'Support obligations',
  'Administration',
]
const dollars = (n: number) => z.array(amount).length(n)
const plan = z.object({
  hours: amount,
  engineering: amount,
  allowances: z.string().min(1),
  additional: amount,
  response: z.string(),
  retention: z.string(),
  monitoring: z.string(),
  specification: z.string(),
  availability: z.string(),
  overages: z.string(),
})
export const policySchema = z.object({
  offer: offeringSchema.optional(),
  weights: vector(4),
  bounds: z.array(z.array(z.number().positive()).length(5).refine(ordered)).length(4),
  size: vector(6),
  minimumInputs: z.number().int().min(2).max(4),
  difficultyWeights: vector(12),
  thresholds: vector(4).refine(ordered),
  difficulty: vector(5),
  developmentMargin: margin,
  recurringMargin: margin,
  cost: dollars(15),
  billing: dollars(15),
  research: dollars(6),
  hosted: dollars(6),
  managed: dollars(6),
  plans: z.array(plan).length(2),
  milestones: vector(4).refine((a) => D.sum(...a).eq(100)),
  creditDays: z.number().int().min(0).max(3650),
  warrantyDays: z.number().int().nonnegative(),
  validDays: z.number().int().min(1).max(365),
  consultationMinutes: z.number().int().positive(),
})
export type Policy = z.infer<typeof policySchema>
const base = {
  hours: 1,
  engineering: 60,
  allowances: 'Application support only',
  additional: 125,
  response: 'Two business days',
  retention: 'Client responsibility',
  monitoring: 'Client responsibility',
  specification: 'Client infrastructure',
  availability: 'Business hours by agreement',
  overages: 'Approval and estimate required',
}
export const defaults: Policy = {
  weights: [35, 25, 25, 15],
  bounds: [
    [1e6, 5e6, 20e6, 100e6, 500e6],
    [11, 51, 151, 501, 2001],
    [6, 26, 101, 301, 1001],
    [2, 4, 11, 26, 101],
  ],
  size: [0.6, 0.8, 1, 1.25, 1.6, 2],
  minimumInputs: 2,
  difficultyWeights: complexity.map(() => 1),
  thresholds: [1.5, 2.5, 3.5, 4.5],
  difficulty: [1, 1.25, 1.5, 2, 2.5],
  developmentMargin: 0.4,
  recurringMargin: 0.5,
  cost: disciplines.map(() => 60),
  billing: disciplines.map(() => 125),
  research: [250, 500, 1000, 2500, 5000, 10000],
  hosted: [99, 149, 249, 499, 799, 1499],
  managed: [199, 299, 499, 799, 1299, 2499],
  plans: [
    base,
    {
      ...base,
      allowances: '20 GB disk, 100 GB transfer per month',
      retention: '7 days',
      monitoring: '5 minutes',
      specification: '2 vCPU, 4 GB RAM',
    },
  ],
  milestones: [30, 20, 30, 20],
  creditDays: 60,
  warrantyDays: 90,
  validDays: 30,
  consultationMinutes: 60,
}
const count = z.number().int().min(1).max(1e9).optional()
export const company = z.object({
  revenue: z.number().min(0).optional(),
  employees: count,
  users: count,
  locations: count,
})
type Company = z.infer<typeof company>
export function classify(raw: Company, p = defaults, version = 1) {
  const inputs = company.parse(raw)
  const missing = dimensions.filter((k) => inputs[k] == null)
  const scores = dimensions.map((k, i) =>
    inputs[k] == null ? null : 1 + p.bounds[i].filter((v) => inputs[k]! >= v).length,
  )
  const w = scores.map((n, i) => (n ? p.weights[i] : 0))
  const weights = w.map((x) => (x ? new D(x).div(D.sum(...w)).toNumber() : 0))
  const audit = { inputs, missing, weights, scores, version, completeness: 1 - missing.length / 4 }
  if (4 - missing.length < p.minimumInputs)
    return { ...audit, score: null, multiplier: null, tier: null }
  const score = D.sum(...scores.map((n, i) => new D(n || 0).mul(w[i]))).div(D.sum(...w))
  const index = Math.min(4, score.floor().toNumber() - 1)
  const multiplier = new D(p.size[index + 1])
    .sub(p.size[index])
    .mul(score.sub(index + 1))
    .add(p.size[index])
  return {
    ...audit,
    score: score.toNumber(),
    multiplier: multiplier.toNumber(),
    tier: score.round().toNumber() - 1,
  }
}
export const money = (n: D) => {
  if (n.abs().gte(1e12)) throw Error('Amount exceeds supported range')
  return n.toDecimalPlaces(2).toNumber()
}
export const floorPrice = (cost: number, m: number) =>
  new D(cost).div(new D(1).sub(m)).toDecimalPlaces(2, D.ROUND_CEIL).toNumber()
const sum = (values: number[]) => money(D.sum(...values))
export const estimateSchema = z.object({
  company,
  hours: dollars(15),
  ratings: z.array(z.number().int().min(1).max(5)).length(12),
  inHours: z.boolean(),
  expenses: dollars(5),
  recurring: z.array(dollars(9)).length(2),
  researchCost: amount,
  researchAdjustment: amount,
  credit: amount,
  discount: amount,
  overrideTier: z.number().int().min(0).max(5).optional(),
  overridePrice: amount.optional(),
  reason: z.string().trim().max(500).optional(),
})
export type Estimate = z.infer<typeof estimateSchema>
export const blank: Estimate = {
  company: {},
  hours: disciplines.map(() => 0),
  ratings: complexity.map(() => 1),
  inHours: false,
  expenses: expenses.map(() => 0),
  recurring: [monthly.map(() => 0), monthly.map(() => 0)],
  researchCost: 0,
  researchAdjustment: 0,
  credit: 0,
  discount: 0,
}
export function allocate(price: number, credit: number, discount: number, percentages: number[]) {
  let gross = new D(price),
    remaining = gross.sub(credit).sub(discount),
    coupon = new D(credit),
    rebate = new D(discount)
  if (remaining.lt(0) || percentages.length !== 4 || !D.sum(...percentages).eq(100))
    throw Error('Invalid payment allocation')
  return percentages.map((percent, i) => {
    const part =
      i === 3 ? gross : D.min(gross, new D(price).times(percent).div(100).toDecimalPlaces(2))
    gross = gross.sub(part)
    const applied = D.min(part, coupon),
      saved = D.min(part.sub(applied), rebate)
    coupon = coupon.sub(applied)
    rebate = rebate.sub(saved)
    const due = part.sub(applied).sub(saved)
    remaining = remaining.sub(due)
    return {
      percent,
      gross: money(part),
      credit: money(applied),
      discount: money(saved),
      due: money(due),
      remaining: money(remaining),
    }
  })
}

export function recurringQuote(p: Policy, tier: number, i: number, extra: number[] = []) {
  const plan = p.plans[i],
    details = p.offer?.services[i][tier]
  const costs = details?.costs.map((x) => x ?? 0) ?? []
  const delivery = sum([
    ...costs,
    ...extra,
    money(new D(details?.hours ?? plan.hours).mul(plan.engineering)),
  ])
  const minimum = floorPrice(delivery, p.recurringMargin)
  const monthly = Math.max(minimum, (i ? p.managed : p.hosted)[tier])
  return { delivery, minimum, monthly }
}

export function commercialPrice(base: number, size: number, difficulty: number) {
  return money(new D(base).mul(size).mul(difficulty))
}
export function quote(raw: Estimate, p = defaults, version = 1) {
  const input = estimateSchema.parse(raw)
  const classification = classify(input.company, p, version)
  if (classification.tier === null) throw Error('Insufficient company inputs')
  const tier = input.overrideTier ?? classification.tier
  const overridden = input.overrideTier != null || input.overridePrice != null
  if (overridden && !input.reason) throw Error('Document the override')
  const size = input.overrideTier == null ? classification.multiplier : p.size[tier]
  const score = D.sum(...input.ratings.map((x, i) => new D(x).mul(p.difficultyWeights[i]))).div(
    D.sum(...p.difficultyWeights),
  )
  const level = p.thresholds.filter((x) => score.gte(x)).length
  const complexityMultiplier = input.inHours ? 1 : p.difficulty[level]
  const labor = (rates: number[]) => input.hours.map((h, i) => money(new D(h).mul(rates[i])))
  const lineCosts = labor(p.cost),
    linePrices = labor(p.billing)
  const cost = sum([...lineCosts, ...input.expenses])
  const minimum = floorPrice(cost, p.developmentMargin)
  const commercial = commercialPrice(sum(linePrices), size!, complexityMultiplier)
  const recommended = Math.max(commercial, minimum)
  const price = input.overridePrice ?? recommended
  const research = Math.max(
    floorPrice(input.researchCost, p.developmentMargin),
    money(new D(p.research[tier]).add(input.researchAdjustment).mul(complexityMultiplier)),
  )
  const payable = money(new D(price).minus(input.credit).minus(input.discount))
  if (payable < 0) throw Error('Discount and credit exceed price')
  const profit = money(new D(payable).minus(cost))
  const schedule = allocate(price, input.credit, input.discount, p.milestones)
  const milestones = schedule.map((r) => r.due)
  const recurring = p.plans.map((_, i) => recurringQuote(p, tier, i, input.recurring[i]))
  return {
    schedule,
    input,
    classification,
    tier,
    size,
    complexity: score.toNumber(),
    level,
    complexityMultiplier,
    lineCosts,
    linePrices,
    cost,
    minimum,
    commercial,
    recommended,
    range: [minimum, recommended],
    research,
    price,
    payable,
    profit,
    margin: payable ? new D(profit).div(payable).toNumber() : null,
    requiresApproval: overridden || payable < minimum,
    milestones,
    recurring,
  }
}
