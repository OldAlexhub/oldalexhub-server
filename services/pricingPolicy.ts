import { releaseTemplate, names } from './features'
import { Decimal as D } from 'decimal.js'
import { commercialLabels, extraLabels, template, type Offering } from './offering'
import { tiers, recurringQuote, money, type Policy, floorPrice } from './pricingEngine'
import { plans } from '../shared/proposal'
import { usd } from '../shared/comparison'
export type Catalog = Policy & { offer: Offering }
export const ownership = ['Complete Independence', 'We maintain', 'We host and maintain']
export const annual = (price: number) => money(new D(price).times(12))
export const pending = 'Subject to assessment'
export function prepare(policy: Policy): Catalog {
  const p = structuredClone(policy)
  if (!p.offer) {
    p.offer = template(p.plans)
    if (p.hosted[0] === 99) p.hosted[0] = 125
  }
  return p as Catalog
}
export function upgrade(policy: Policy) {
  const p = prepare(policy)
  if (!p.offer.release) {
    p.offer.release = releaseTemplate()
    p.offer.reviewed = false
    p.offer.independentRate = 150
    p.hosted = [1200, 2000, 3500, 5500, 7500, 10000]
    p.managed = p.hosted.map((v) => v + 500)
    p.research = p.offer.release.ceilings.map((v) => v * 0.05)
    for (const list of p.offer.services)
      list.forEach((s, i) => {
        s.hours = [10, 15, 25, 40, 55, 75][i]
        s.additional = 150
        s.availability = ''
        s.response = ''
        s.monitoring = ''
        s.retention = ''
      })
    p.offer.terms.billing = 'Day 61 from the agreed project start, unless otherwise agreed.'
  }
  return p
}
export function prices(p: Policy) {
  return tiers.map((name, tier) => {
    const rates = [0, ...p.plans.map((_, i) => recurringQuote(p, tier, i).monthly)]
    return { name, research: p.research[tier], monthly: rates, annual: rates.map(annual) }
  })
}
export function readiness(p: Policy) {
  const issues: string[] = []
  if (!p.offer) return ['Prepare and review the public pricing fields first.']
  const o = p.offer
  if (!o.reviewed)
    issues.push('Confirm delivery costs, customer-facing wording, service limits and terms.')
  if (p.minimumInputs !== 2) issues.push('Require two measures and allow revenue to be omitted.')
  if (p.bounds.slice(1).some((row) => row.some((v) => !Number.isInteger(v) || v <= 1 || v > 1e9)))
    issues.push('Use whole company thresholds above one.')
  if (!D.sum(...p.milestones).eq(100)) issues.push('Milestones must total 100%.')
  if (
    p.size.some((n, i) => i && n < p.size[i - 1]) ||
    p.difficulty.some((n, i) => i && n < p.difficulty[i - 1]) ||
    p.thresholds[0] <= 1 ||
    p.thresholds[3] > 5
  )
    issues.push('Review multiplier order and complexity thresholds.')
  if (o.solutions.length < 6) issues.push('Retain the six baseline solution categories.')
  if (!o.independentIncrement)
    issues.push('Confirm the minimum billing increment for independent engineering.')
  if (
    p.research.includes(0) ||
    !o.independentRate ||
    !p.consultationMinutes ||
    !p.warrantyDays ||
    (!p.creditDays && o.creditPercent)
  )
    issues.push('Review zero research, engineering, consultation, warranty or credit settings.')
  if (new Set(o.solutions.map((v) => v.name.toLowerCase())).size !== o.solutions.length)
    issues.push('Solution names must be unique.')
  if (o.release) {
    const r = o.release
    if (!D.sum(...r.weights).eq(100)) issues.push('Service weights must total 100%.')
    if (!r.capacity || r.reserve.includes(null))
      issues.push('Confirm release capacity and all launch cost allowances.')
    r.items.forEach((v, i) => {
      if (!v.scope || !v.hours) issues.push(names[i] + ' · set scope and engineering hours')
    })
    r.ceilings.forEach((v, i) => {
      if (v > 12000 || v < (r.ceilings[i - 1] ?? 0))
        issues.push(tiers[i] + ' · check release ceiling')
      if (
        money(new D(v).mul(r.researchPercent).div(100)) !== p.research[i] ||
        p.research[i] < floorPrice(r.reserve[0] ?? 0, p.developmentMargin)
      )
        issues.push(tiers[i] + ' · check research fee and delivery cost')
      if (new D(p.managed[i]).minus(p.hosted[i]).toNumber() !== 500)
        issues.push(tiers[i] + ' · managed plan must add $500')
    })
  } else
    for (const s of o.solutions) {
      if (new D(s.high ?? s.low).mul(p.size[5]).mul(p.difficulty[4]).gt(1e7))
        issues.push(s.name + ' · range exceeds supported investment size')
      if (s.high !== null && s.high < s.low) issues.push(s.name + ' · maximum below minimum')
      if (!s.included || !s.assumptions || !s.deliveryCost || !s.researchCost)
        issues.push(
          s.name + ' · confirm features, delivery assumptions and research and development costs',
        )
      if (
        s.researchCost &&
        p.research.some((fee) =>
          new D(fee)
            .add(s.scopeAdjustment)
            .mul(p.difficulty[0])
            .toDecimalPlaces(2)
            .lt(floorPrice(s.researchCost!, p.developmentMargin)),
        )
      )
        issues.push(s.name + ' · starting research below protected delivery cost')
      if (
        s.deliveryCost &&
        new D(s.low)
          .mul(p.size[0])
          .mul(p.difficulty[0])
          .toDecimalPlaces(2)
          .lt(floorPrice(s.deliveryCost, p.developmentMargin))
      )
        issues.push(s.name + ' · starting price below protected delivery cost for Micro')
    }
  for (const [k, label] of Object.entries(commercialLabels))
    if (!o.terms[k as keyof typeof o.terms]) issues.push('Missing term · ' + label)
  for (const [k, label] of Object.entries(extraLabels)) {
    const r = o.extras[k as keyof typeof o.extras]
    if (!r.allowance || !r.unit || !r.method || !r.trigger || r.handling === 'Review')
      issues.push('Complete disclosure · ' + label)
  }
  o.services.forEach((list, i) =>
    list.forEach((s, t) => {
      const name = plans[i] + ' / ' + tiers[t] + ' · '
      const price = (i ? p.managed : p.hosted)[t]
      const rec = recurringQuote(p, t, i)
      if (
        !price ||
        !s.additional ||
        !s.increment ||
        !s.rollover ||
        !s.response ||
        !s.availability ||
        !s.overages ||
        !p.plans[i].engineering ||
        s.costs.includes(null)
      )
        issues.push(name + 'check rates, billing, support and all delivery costs')
      if (
        i &&
        (!s.capacity ||
          !s.backup ||
          !s.retention ||
          !s.monitoring ||
          !s.ssl ||
          !s.recovery ||
          !s.storage ||
          !s.transfer ||
          s.storageRate === null ||
          s.transferRate === null ||
          !s.costs.some((n) => n))
      )
        issues.push(name + 'complete infrastructure, overage rates, hosting costs and recovery')
      if (price < rec.minimum)
        issues.push(name + 'monthly price must be at least ' + usd(rec.minimum))
      if (!new D(annual(price)).eq(new D(price).mul(12))) issues.push(name + 'check annual total')
    }),
  )
  if (
    /\b(unlimited|guaranteed|always free|no downtime|100% uptime|tbd|tba)\b/i.test(
      JSON.stringify(o),
    )
  )
    issues.push('Replace unsupported promises or placeholders with specific approved limits.')
  return issues
}

export const triggers = [
  'Project starts',
  'Prototype approved',
  'Development completed',
  'Final delivery accepted',
]
export function table(p: Catalog, t: number) {
  const { offer: o } = p
  const [c, m] = o.services.map((list) => list[t])
  const term = o.terms
  const customer = 'Customer responsibility',
    na = 'Not applicable',
    inc = 'Included',
    limit = 'Included within stated limits'
  const format = (n: number | null, unit: string) => (n === null ? pending : n + ' ' + unit)
  const shared = (s: string) => [s || pending, s || pending, s || pending]
  const rows: Record<string, string[]> = {}
  for (const k of [
    'Custom software ownership',
    'Source code access',
    'Repository access',
    'Data ownership',
    'Administrative access',
    'Technical documentation',
    'Deployment documentation',
    'Database schema and data export',
  ])
    rows[k] = shared('Included as agreed')
  rows['Ownership transfer'] = shared('After agreed payment')
  rows['Employee training'] = shared(term.training)
  rows['Defect warranty'] = shared(
    p.warrantyDays + ' days · ' + (term.warranty || 'scope subject to agreement'),
  )
  for (const k of [
    'Application maintenance',
    'Dependency updates',
    'Application security updates',
    'Technical troubleshooting',
    'Minor modifications',
  ])
    rows[k] = [customer, limit, limit]
  rows['Included engineering hours per month'] = ['0', String(c.hours), String(m.hours)]
  rows['Additional engineering per hour'] = [o.independentRate, c.additional, m.additional].map(usd)
  rows['Billing increment'] = [
    format(o.independentIncrement, 'hours'),
    ...[c, m].map((s) => format(s.increment, 'hours')),
  ]
  rows['Unused hours'] = [na, c.rollover || pending, m.rollover || pending]
  rows['Technical support'] = ['Available for additional cost', limit, limit]
  rows['Support availability'] = [
    term.engineering || pending,
    c.availability || pending,
    m.availability || pending,
  ]
  rows['Response targets'] = [na, c.response || pending, m.response || pending]
  for (const [k, v] of Object.entries({
    Hosting: m.capacity,
    'Server administration': inc,
    'Database administration': inc,
    'Storage allowance': format(m.storage, 'GB'),
    'Monthly bandwidth': format(m.transfer, 'GB'),
    'Infrastructure monitoring': m.monitoring,
    'Backup frequency': m.backup,
    'Backup retention': m.retention,
    'Disaster recovery': m.recovery,
    'Infrastructure scaling management': limit,
    'Deployment management': limit,
    'SSL management': m.ssl,
  }))
    rows[k] = [customer, customer, v || pending]
  rows['Usage overages'] = [na, c.overages || pending, m.overages || pending]
  rows['Third-party fees'] = shared(term.vendors)
  rows['Cancellation terms'] = [na, term.cancellation || pending, term.cancellation || pending]
  rows['Migration assistance'] = shared(term.migration)
  rows['Mandatory OAH per-user licensing'] = shared('None')
  const r = prices(p)[t]
  rows['Monthly OAH base'] = r.monthly.map(usd)
  rows['Annual OAH base'] = r.annual.map(usd)
  return rows
}

export function extras(p: Catalog, t: number) {
  const o = p.offer,
    m = o.services[1][t]
  const list = Object.entries(extraLabels).map(([k, name]) => ({
    name,
    ...o.extras[k as keyof typeof o.extras],
  }))
  const rate = (n: number | null) => (n === null ? pending : usd(n))
  return [
    ...ownership.map((name, i) => ({
      name: name + ' · additional engineering',
      allowance: (i ? o.services[i - 1][t].hours : 0) + ' h/month',
      unit: 'hour',
      method: rate(i ? o.services[i - 1][t].additional : o.independentRate),
      trigger: 'Beyond included hours, outside warranty',
      handling: 'OAH',
    })),
    ...['storage', 'bandwidth'].map((k, i) => ({
      name: 'Additional managed ' + k,
      allowance:
        (i ? m.transfer : m.storage) === null ? pending : (i ? m.transfer : m.storage) + ' GB',
      unit: 'GB/month',
      method: rate(i ? m.transferRate : m.storageRate),
      trigger: 'Above the managed allowance',
      handling: 'OAH',
    })),
    ...list,
  ].map((r) => ({
    ...r,
    approval:
      r.handling === 'Tax'
        ? 'Statutory, as applicable'
        : r.handling === 'Direct'
          ? 'Customer contracts directly'
          : r.handling === 'Included'
            ? 'Within agreed scope'
            : 'Authorize before additional work',
  }))
}
