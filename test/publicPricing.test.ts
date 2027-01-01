import { it, expect } from 'vitest'
import { reviewed, approvedRelease } from './pricingFixture'
import { allocate, defaults, policySchema, recurringQuote } from '../services/pricingEngine'
import { calculate, creditCap } from '../services/publicPricing'
import { example, design } from '../services/features'
import { upgrade, prices, readiness, prepare } from '../services/pricingPolicy'
import { reportLines } from '../services/pricingReport'
import { usd } from '../shared/comparison'
const p = reviewed()
const base = {
  tier: 1,
  solution: 3,
  investment: 20000,
  hosting: 0,
  maintenance: 0,
  engineering: 0,
  other: 0,
  training: 0,
  migration: 0,
  setup: 0,
  vendor: 0,
  future: 0,
}
it('reconciles every required projection with the payment schedule and PDF data', () => {
  const r = calculate(p, 1, base)
  expect(r).toMatchObject({ research: 500, applied: 500, initial: 20000, balance: 19500 })
  expect(r.schedule.map((x) => x.due)).toEqual([5500, 4000, 6000, 4000])
  expect(r.schedule.map((x) => x.remaining)).toEqual([14000, 10000, 4000, 0])
  const expected = [
    [0, 0, 20000, 20000, 20000, 20000],
    [149, 1788, 21788, 25364, 28940, 37880],
    [299, 3588, 23588, 30764, 37940, 55880],
  ]
  const pdf = reportLines(p, r).flat().join(' ')
  r.options.forEach((o, i) => {
    expect(o.oneTime).toBe(20000)
    expect(o.unknown).toEqual([])
    for (const k of ['oah', 'cost'] as const)
      expect([o.monthly, o.annual, ...[0, 2, 4, 9].map((j) => o.comparison[j][k])]).toEqual(
        expected[i],
      )
    for (const v of expected[i]) expect(pdf).toContain(usd(v))
  })
  expect(pdf).toContain(usd(5500))
  expect(pdf).not.toMatch(/private test|margin|delivery cost|profitability/i)
})
it('explores all sizes, calculates annual base charges and applies discrete vs interpolated rules', () => {
  expect(prices(p).map((row) => row.annual)).toEqual([
    [0, 1500, 2388],
    [0, 1788, 3588],
    [0, 2988, 5988],
    [0, 5988, 9588],
    [0, 9588, 15588],
    [0, 17988, 29988],
  ])
  for (let tier = 0; tier < 6; tier++) {
    const r = calculate(p, 1, { tier })
    expect(r).toMatchObject({ tier, low: 10000 * p.size[tier], research: p.research[tier] })
    expect(r.options.map((o) => o.monthly)).toEqual([0, p.hosted[tier], p.managed[tier]])
  }
  expect(calculate(p, 1, { company: { employees: 51, users: 6 } })).toMatchObject({
    tier: 2,
    low: 9000,
    research: 1000,
  })
  expect(calculate(p, 1, { tier: 2, solution: 5 })).toMatchObject({ high: null, low: 100000 })
  const custom = calculate(p, 1, { tier: 1, solution: null })
  expect(custom.initial).toBeNull()
  expect(custom.options[0].comparison).toEqual([])
})
it('applies complexity once to research and a single selected solution', () => {
  for (let i = 0; i < 5; i++) {
    const q = calculate(p, 2, { tier: 2, solution: 0, answers: Array(12).fill(i + 1) })
    expect(q.low).toBe(2500 * p.difficulty[i])
    expect(q.high).toBe(7500 * p.difficulty[i])
    expect(q.research).toBe(1000 * p.difficulty[i])
  }
  const changed = reviewed()
  changed.offer.solutions[3].scopeAdjustment = 100
  expect(calculate(changed, 1, base).research).toBe(600)
  changed.offer.solutions[3].researchCost = 900
  expect(calculate(changed, 1, base).research).toBe(1500)
})
it('protects profitability, supports partial credits and consumes the earliest installment first', () => {
  const partial = reviewed()
  partial.offer.creditPercent = 50
  expect(creditCap(partial, 123.45)).toBe(61.73)
  expect(calculate(partial, 1, base).initial).toBe(20250)
  expect(calculate(p, 1, { ...base, credit: false }).initial).toBe(20500)
  expect(calculate(p, 1, { ...base, creditLimit: 125 }).initial).toBe(20375)
  const rows = allocate(100.01, 62, 8, [30, 20, 30, 20])
  expect(rows.map((v) => v.due)).toEqual([0, 0, 10, 20.01])
  expect(rows[3].remaining).toBe(0)
  expect(() => allocate(10, 11, 0, [30, 20, 30, 20])).toThrow()
  const q = reviewed()
  q.offer.solutions[3].deliveryCost = 11940
  expect(calculate(q, 1, base).applied).toBe(100)
  q.offer.solutions[3].deliveryCost = 18000
  expect(calculate(q, 1, { tier: 1 }).low).toBe(30000)
})
it('separates external costs and charges for overages, hours, and escalation', () => {
  const r = calculate(p, 1, {
    ...base,
    hosting: 100,
    maintenance: 200,
    other: 3,
    engineering: 7,
    extraHours: 1.1,
    storage: 21,
    bandwidth: 104,
    escalation: 10,
    future: 1000,
    vendor: 50,
    current: 50,
  })
  expect(r.options.map((o) => o.externalMonthly)).toEqual([310, 110, 10])
  expect(r.options[2]).toMatchObject({
    disk: 2,
    transfer: 12,
    engineering: 31.25,
    additional: 45.25,
    oneTime: 20050,
    breakEven: null,
  })
  expect(r.options[2].comparison[0].cost).toBe(25301)
  expect(r.options[2].comparison[1].cost).toBe(29977.16)
  expect(r.options[2].savings).toBeLessThan(0)
  expect(calculate(prepare(defaults), 1, { tier: 1, storage: 40 }).options[2].disk).toBeNull()
  expect(calculate(p, 1, { tier: 1 }).options[0].unknown).toContain('External hosting')
})
it('blocks incomplete, unprofitable or unsupported drafts without changing active configuration', () => {
  const next = prepare(defaults)
  expect(defaults.hosted[0]).toBe(99)
  expect(next.hosted[0]).toBe(125)
  expect(recurringQuote(defaults, 0, 0).minimum).toBe(120)
  expect(readiness(next).length).toBeGreaterThan(10)
  expect(readiness(p)).toEqual([])
  const bad = reviewed()
  bad.hosted[0] = 99
  bad.offer.terms.renewal = 'Unlimited 100% uptime'
  expect(readiness(bad).join(' ')).toMatch(/monthly price/)
  expect(readiness(bad).join(' ')).toMatch(/unsupported/)
  expect(() => policySchema.parse({ ...p, milestones: [30, 30, 30, 30] })).toThrow()
})
it('distinguishes omitted costs and comparison inputs from confirmed zeros', () => {
  const r = calculate(p, 1, { tier: 1, extraHours: 1.1 })
  expect(r.options[0]).toMatchObject({
    externalMonthly: null,
    externalAnnual: null,
    oneTimeExtras: null,
    savings: null,
    engineering: 156.25,
  })
  expect(reportLines(p, r).flat().join(' ')).toContain(
    'External monthly and annual costs still need assessment.',
  )
  expect(r.options[2].unknown).toEqual(expect.not.arrayContaining(['External hosting']))
  expect(calculate(p, 1, base).options[0]).toMatchObject({
    externalMonthly: 0,
    externalAnnual: 0,
    oneTimeExtras: 0,
  })
})
it('stages without editing previous terms, gates approval and protects each tier', () => {
  const v1 = reviewed()
  const candidate = upgrade(v1)
  expect(v1.research[1]).toBe(500)
  expect(readiness(candidate).length).toBeGreaterThan(28)
  const policy = approvedRelease()
  expect(readiness(policy)).toEqual([])
  for (const [tier, cap] of [2000, 3500, 5000, 7500, 10000, 12000].entries()) {
    const r = calculate(policy, 5, {
      tier,
      design: {
        ...example,
        products: [1, 2, 3, 4, 5],
        functions: [1, 2, 3, 4, 5, 6, 7],
        systems: 90,
      },
    })
    expect(r.release!.deferred.length).toBeGreaterThan(0)
    expect(r.gross).toBeLessThanOrEqual(cap)
    expect(r.research).toBe(cap * 0.05)
    expect(policy.offer.services[1][tier].hours).toBe([10, 15, 25, 40, 55, 75][tier])
    expect(r.options[2].monthly - r.options[1].monthly).toBe(500)
  }
  expect(design.safeParse({ ...example, eligibility: 'Adult entertainment' }).success).toBe(false)
})
it('deduplicates prerequisites, guards profitability and keeps research separate from discounts', () => {
  const p = approvedRelease()
  const a = {
    ...base,
    investment: undefined,
    plan: 2,
    design: { ...example, products: [1, 2], functions: [0, 3, 4], contract: true },
  }
  const r = calculate(p, 6, a)
  expect(r.release!.items).toHaveLength(5)
  expect(r.release!.discounts).toEqual([0, 144, 288])
  expect(r.applied).toBe(175)
  expect(r.schedule.reduce((n, item) => n + item.due, 0)).toBe(977)
  expect(r.options[2].comparison[0].cost).toBe(26152)
  expect(calculate(p, 6, { ...a, design: { ...a.design, contract: false } }).discount).toBe(0)
  p.offer.release!.capacity = 0.01
  expect(calculate(p, 6, a).gross).toBeNull()
  p.offer.release!.capacity = 100
  p.offer.release!.reserve[1] = 10000
  expect(calculate(p, 6, a).gross).toBeNull()
})
it('covers fixed delivery costs across the entire release and explains shared requirements', () => {
  const p = approvedRelease()
  p.offer.release!.reserve[1] = 700
  const r = calculate(p, 6, { tier: 1, design: { ...example, products: [1, 2] } })
  expect(r.gross).toBe(1440)
  expect(r.release!.items.find((i) => i.name === 'Database')?.supports).toContain('Customer portal')
  expect(r.release!.deferred).toEqual([])
})
