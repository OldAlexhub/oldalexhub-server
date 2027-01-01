import { Decimal as D } from 'decimal.js'
import { money, floorPrice, commercialPrice } from './pricingEngine'
import { names, describe, type Design } from './features'
import type { Catalog } from './pricingPolicy'
const dependencies: Record<number, number[]> = {
  1: [9, 10],
  2: [7, 9, 10],
  3: [7, 9, 10],
  6: [7, 9, 10],
  7: [9, 10],
  8: [7],
  11: [9, 10],
  12: [9],
  13: [9, 10],
  14: [10],
  15: [10],
  16: [9, 10],
  17: [10],
  18: [9],
  19: [10],
  21: [10],
  22: [10],
  23: [9, 10],
  24: [9, 10],
  25: [9, 10],
  26: [10],
  27: [10],
}
export function build(
  p: Catalog,
  tier: number,
  size: number,
  d: Design,
  users = 1,
  existing = false,
  additional: number[] = [],
) {
  const config = p.offer.release!
  const m = d.management
  const recommendation =
    m[7] === 1 || m.slice(2, 5).every((v) => v === 1)
      ? 0
      : m[3] === 2 || (m[1] === 2 && m[0] === 2)
        ? 2
        : m[2] === 2 || m[4] === 2 || m[7] === 2
          ? 1
          : 0
  const why = [
    'You retain full control. Budget for your own hosting and support. No paid service was assumed.',
    'You want help with the application while keeping responsibility for infrastructure.',
    'Your answers indicate a need for help with hosting or backups as well as the application.',
  ][recommendation]
  const requested = new Set<number>(additional)
  const review: string[] = []
  for (const v of d.products) {
    if (v <= 5) requested.add(v)
    if (v === 6) requested.add(19)
    if (v === 7) requested.add(13)
    if (v === 8 && !d.ai.length) review.push('AI scope')
    if (v >= 9) review.push('Custom requirements')
  }
  for (const v of d.functions)
    requested.add([7, 8, 6, 9, 10, 11, 12, 13, 15, 16, 16, 14, 17, 18, 19, 20][v])
  if (d.functions.includes(10)) review.push('Resource rules beyond scheduling')
  if (d.mobile.includes(6)) requested.add(14)
  if (d.desktop.includes(4)) requested.add(10)
  if (
    d.mobile.some((v) => [2, 3, 4, 5, 7].includes(v)) ||
    d.desktop.some((v) => [2, 3, 5].includes(v))
  )
    review.push('Device capabilities and publishing')
  for (const v of d.ai) requested.add(21 + v)
  if (d.systems) requested.add(17)
  if (d.workflows) requested.add(19)
  if (d.languages) requested.add(20)
  const qty = (v: number) =>
    v === 17 ? (d.systems ?? 1) : v === 19 ? (d.workflows ?? 1) : v === 20 ? (d.languages ?? 1) : 1
  const ceiling = config.ceilings[tier]
  const deferred: string[] = []
  let picked = new Set<number>()
  function metrics(ids: Set<number>) {
    let base = new D(0),
      effort = new D(0)
    for (const i of ids) {
      const it = config.items[i]
      base = base.add(new D(it.price).mul(qty(i)))
      effort = effort.add(new D(it.hours ?? 0).mul(qty(i)))
    }
    const cost = money(
      effort.mul(p.cost[4]).add(D.sum(...config.reserve.slice(1).map((n) => n ?? 0))),
    )
    return {
      subtotal: money(base),
      gross: commercialPrice(money(base), size, 1),
      hours: effort.toNumber(),
      floor: floorPrice(cost, p.developmentMargin),
    }
  }
  function include(ids: Set<number>, feature: number) {
    if (ids.has(feature)) return
    ids.add(feature)
    dependencies[feature]?.forEach((x) => include(ids, x))
  }
  function fits(ids: Set<number>) {
    const r = metrics(ids)
    return r.gross <= ceiling && r.hours <= (config.capacity ?? Infinity) && r.gross >= r.floor
  }
  // Evaluate shared reserves against the whole release before trimming by priority.
  for (const v of requested) include(picked, v)
  if (!fits(picked)) {
    picked = new Set()
    const candidate = new Set<number>()
    for (const v of requested) {
      const trial = new Set(candidate)
      include(trial, v)
      const r = metrics(trial)
      if (r.gross > ceiling || r.hours > (config.capacity ?? Infinity)) continue
      if (r.gross >= r.floor) {
        picked = trial
      } else if (picked.size) continue
      include(candidate, v)
    }
    for (const v of requested)
      if (!picked.has(v)) {
        const trial = new Set(picked)
        include(trial, v)
        if (fits(trial)) picked = trial
      }
    for (const v of requested) if (!picked.has(v)) deferred.push(names[v])
  }
  const { subtotal, gross, floor, hours } = metrics(picked)
  const useful =
    additional.length > 0 || [...picked].some((i) => i <= 6 || i === 13 || i === 19 || i >= 21)
  const items = [...picked].map((i) => ({
    name: names[i],
    count: qty(i),
    unit: config.items[i].price,
    amount: money(new D(config.items[i].price).mul(qty(i))),
    scope: config.items[i].scope,
    required: !requested.has(i),
    supports: [...picked].filter((j) => dependencies[j]?.includes(i)).map((j) => names[j]),
  }))
  const scores = [
    picked.size / 12,
    (m[6] || 1) / 3,
    (m[5] || 1) / 3,
    (d.systems ?? Number(picked.has(17))) / 5,
    (d.volume ?? 0) / 10000,
    (m[4] || 1) / 2,
    users / 300,
    (d.departments ?? 1) / 5,
    (d.volume ?? 0) / 50000,
  ]
  const workload = Math.round(scores.reduce((s, v, i) => s + Math.min(1, v) * config.weights[i], 0))
  const rates = [0, ...config.discounts].map((n, i) =>
    existing ? (config.preferred ?? 0) : i && d.contract ? n : 0,
  )
  const discounts = rates.map((v) => money(new D(gross).mul(v).div(100)))
  const eligible = discounts.map((discount) => useful && money(D.sub(gross, discount)) >= floor)
  return {
    floor,
    hours,
    public: {
      ceiling,
      review,
      deferred,
      items,
      subtotal,
      gross: useful ? gross : null,
      discounts,
      eligible,
      recommendation,
      why,
      answers: describe(d),
      assessment:
        workload >= 65
          ? 'Higher demand. Confirm additional capacity and response coverage before agreeing a plan.'
          : 'Confirm workload and coverage against included service hours.',
    },
  }
}
