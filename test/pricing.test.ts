import { it, expect } from 'vitest'
import {
  blank,
  defaults,
  policySchema,
  classify,
  dimensions,
  quote,
  floorPrice,
} from '../services/pricingEngine'
import { compare, sample } from '../shared/comparison'
it('covers every company boundary', () => {
  policySchema.parse(defaults)
  defaults.bounds.forEach((row, i) =>
    row.forEach((limit, j) => {
      for (const delta of [-1, 0])
        expect(classify({ [dimensions[i]]: limit + delta }).scores[i]).toBe(j + 2 + delta)
    }),
  )
})
it('weights and interpolates, redistributing unavailable revenue', () => {
  expect(classify({ revenue: 5e6, employees: 11, users: 101, locations: 2 })).toMatchObject({
    score: 2.85,
    multiplier: 0.97,
  })
  expect(classify({ users: 6, employees: 51 })).toMatchObject({
    score: 2.5,
    multiplier: 0.9,
    weights: [0, 0.5, 0.5, 0],
  })
  expect(classify({ users: 3 }).score).toBeNull()
})
const input = {
  ...blank,
  company: { employees: 1, users: 2 },
  hours: [100, ...blank.hours.slice(1)],
}
it('enforces floors and identifies adjustments that require approval', () => {
  expect(floorPrice(4000, 0.4)).toBe(6666.67)
  const r = quote({ ...input, discount: 1, credit: 10 })
  expect(r).toMatchObject({
    cost: 6000,
    minimum: 10000,
    recommended: 10000,
    payable: 9989,
    requiresApproval: true,
  })
  expect(r.recurring[0].monthly).toBe(120)
  expect(r.recurring[1].monthly).toBe(199)
  expect(() => quote({ ...input, overrideTier: 3 })).toThrow()
})
it('avoids double complexity and rounds installments to the cent', () => {
  const ratings = input.ratings.map(() => 5)
  const q = quote({ ...input, ratings, inHours: true, discount: 0.01 })
  expect(q.complexityMultiplier).toBe(1)
  expect(quote({ ...input, ratings }).complexityMultiplier).toBe(2.5)
  expect(q.milestones.reduce((a, b) => a + Math.round(b * 100), 0)).toBe(999999)
})
it('rounds fractional hours before summing and protects research costs', () => {
  const r = quote({ ...input, hours: disciplinesForTest(), researchCost: 4000 })
  expect(r.cost).toBe(9)
  expect(r.research).toBe(6666.67)
  function disciplinesForTest() {
    return blank.hours.map(() => 0.01)
  }
})
it('discounted results use actual cash timing', () => {
  const result = compare({ ...sample, discount: 8, annual: 50, labor: 40, future: 1800 })
  expect(result.npv).toBeLessThan(result.savings)
  expect(result.savings).toBe(102910)
})
it('matches the five-year example', () =>
  expect(compare(sample)).toMatchObject({
    buy: 180000,
    build: 77940,
    savings: 102060,
    percent: 56.7,
    monthly: 2201,
    breakEven: 14,
    npv: 102060,
  }))
it('can favor subscriptions', () =>
  expect(compare({ ...sample, monthly: 50 })).toMatchObject({
    breakEven: null,
    monthly: -749,
    savings: -74940,
  }))
