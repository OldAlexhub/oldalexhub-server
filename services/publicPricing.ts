import { build } from './release'
import {
  names,
  products,
  functions,
  specials,
  management,
  choices,
  design,
  stages,
  ends,
} from './features'
import { z } from 'zod'
import { Decimal as D } from 'decimal.js'
import {
  company,
  dimensions,
  tiers,
  blank,
  quote,
  allocate,
  commercialPrice,
  recurringQuote,
  money,
  floorPrice,
} from './pricingEngine'
import { type Catalog, annual, prices, table, extras, ownership, triggers } from './pricingPolicy'
import { compare, sample, usd } from '../shared/comparison'
import { milestones } from '../shared/proposal'
import { fail, digest } from '../middleware/security'

const count = z.number().int().nonnegative()
const cash = z.number().nonnegative().max(1e7).multipleOf(0.01)
const expense = cash.optional()
export const questions = [
  'How many departments will use it?',
  'Connections to existing systems',
  'Data storage and structure',
  'Moving historical records',
  'Automated workflows',
  'Advanced analytics or AI',
  'Special security controls',
  'Custom reports',
  'Different permission levels',
  'Continuous availability',
  'Regulatory requirements',
  'Deployment and employee training',
]
export const levels = ['Basic', 'Standard', 'Advanced', 'Complex', 'Mission Critical']
export const expenseLabels = {
  hosting: 'External hosting',
  maintenance: 'Internal maintenance',
  engineering: 'External engineering',
  other: 'Other monthly costs',
  training: 'Additional training',
  migration: 'Additional data migration',
  setup: 'Setup outside scope',
  vendor: 'One-time third-party expenses',
  future: 'Future development at month 12',
}
export const selections = z.strictObject({
  design: design.optional(),
  version: count.positive().optional(),
  tier: count.max(5).optional(),
  company: company.strict().optional(),
  solution: count.max(29).nullable().default(3),
  answers: z
    .array(count.max(5))
    .length(12)
    .default(() => Array(12).fill(0)),
  investment: expense,
  credit: z.boolean().default(true),
  creditLimit: expense,
  plan: count.max(2).default(1),
  years: z.literal([1, 3, 5, 10]).default(5),
  current: expense,
  escalation: cash.max(50).default(0),
  increase: cash.max(50).default(0),
  hosting: expense,
  maintenance: expense,
  engineering: expense,
  other: expense,
  training: expense,
  migration: expense,
  setup: expense,
  vendor: expense,
  future: expense,
  extraHours: cash.max(744).default(0),
  storage: cash.max(1e6).default(0),
  bandwidth: cash.max(1e6).default(0),
})
export type Selection = z.infer<typeof selections>
export function catalog(p: Catalog, version: number, preview: boolean) {
  return {
    version,
    preview,
    release: p.offer.release
      ? {
          products,
          functions,
          specials,
          management,
          choices,
          stages,
          ends,
          ceilings: p.offer.release.ceilings,
          discounts: p.offer.release.discounts,
          items: p.offer.release.items.map(({ price, scope }, i) => ({
            price,
            scope,
            name: names[i],
          })),
        }
      : null,
    tiers,
    ownership,
    bounds: p.bounds,
    questions,
    levels,
    expenses: expenseLabels,
    minimumInputs: p.minimumInputs,
    consultation: p.consultationMinutes,
    warranty: p.warrantyDays,
    creditDays: p.creditDays,
    creditPercent: p.offer.creditPercent,
    terms: p.offer.terms,
    solutions: p.offer.solutions.map((s) => s.name),
    rates: prices(p),
  }
}
export function creditCap(p: Catalog | { offer?: Catalog['offer'] }, paid: number) {
  return money(new D(paid).mul(p.offer?.creditPercent ?? 100).div(100))
}

function operating(p: Catalog, tier: number, i: number, a: Selection, initial: number | null) {
  const s = i ? p.offer.services[i - 1][tier] : null
  const monthly = i ? recurringQuote(p, tier, i - 1).monthly : 0
  const unknown: string[] = []
  const external = (keys: (keyof typeof expenseLabels)[]) =>
    keys.map((k) => {
      if (a[k] === undefined) unknown.push(expenseLabels[k])
      return a[k] ?? 0
    })
  const expenses = external([
    'other',
    'engineering',
    ...(!i ? ['maintenance' as const] : []),
    ...(i !== 2 ? ['hosting' as const] : []),
  ])
  const externalMonthly = unknown.length === expenses.length ? null : money(D.sum(...expenses))
  const [training, migration, setup, vendor, future] = external([
    'training',
    'migration',
    'setup',
    'vendor',
    'future',
  ])
  const oneTimeExtras = [a.training, a.migration, a.setup, a.vendor].every((v) => v === undefined)
    ? null
    : money(D.sum(training, migration, setup, vendor))
  const oneTime = initial === null ? null : money(D.add(initial, oneTimeExtras ?? 0))
  const usage = (n: number, limit: number | null, rate: number | null, label: string) => {
    if (i !== 2 || !n || (limit !== null && n <= limit)) return 0
    if (limit === null || rate === null) {
      unknown.push(label)
      return null
    }
    return money(D.sub(n, limit).mul(rate))
  }
  const disk = usage(a.storage, s?.storage ?? null, s?.storageRate ?? null, 'Storage overage')
  const transfer = usage(
    a.bandwidth,
    s?.transfer ?? null,
    s?.transferRate ?? null,
    'Bandwidth overage',
  )
  const hours = D.max(0, D.sub(a.extraHours, s?.hours ?? 0))
  const increment = s ? s.increment : p.offer.independentIncrement
  if (hours.gt(0) && !increment)
    unknown.push('Engineering estimate excludes any minimum billing increment')
  const engineering = money(
    (increment ? hours.div(increment).ceil().mul(increment) : hours).mul(
      s?.additional ?? p.offer.independentRate,
    ),
  )
  const additional = money(D.sum(engineering, disk ?? 0, transfer ?? 0))
  const oah = money(D.add(monthly, additional))
  const total = money(D.add(oah, externalMonthly ?? 0))
  const calculate = (
    implementation: number,
    maintenance: number,
    development: number,
    hosting = 0,
  ) =>
    compare({
      ...sample,
      implementation,
      delay: a.design ? 2 : 0,
      hosting,
      maintenance,
      future: development,
      years: a.years,
      monthly: a.current ?? 0,
      increase: a.increase,
      operatingIncrease: a.escalation,
    })
  const own = oneTime === null ? null : calculate(oneTime, oah, future, externalMonthly ?? 0)
  const fees = initial === null ? null : calculate(initial, oah, 0)
  const comparison =
    own?.annual.map((row, j) => ({
      year: row.year,
      cost: row.build,
      oah: fees!.annual[j].build,
      current: a.current === undefined ? null : row.buy,
      roi: a.current == null ? null : (own?.roi ?? null),
      savings: a.current === undefined ? null : row.savings,
    })) ?? []
  return {
    name: ownership[i],
    monthly,
    annual: annual(monthly),
    disk,
    transfer,
    engineering,
    additional,
    oah,
    oahAnnual: annual(oah),
    externalMonthly,
    externalAnnual: externalMonthly === null ? null : annual(externalMonthly),
    total,
    annualTotal: annual(total),
    oneTime,
    oneTimeExtras,
    unknown,
    comparison,
    savings: a.current === undefined ? null : (own?.savings ?? null),
    operatingSavings: a.current === undefined ? null : (own?.monthly ?? null),
    breakEven: a.current === undefined ? null : (own?.breakEven ?? null),
  }
}

export function calculate(p: Catalog, version: number, raw: unknown, preview = false) {
  const a = selections.parse(raw)
  if (a.version !== undefined && a.version !== version)
    fail(409, 'Pricing changed. Refresh to use the latest prices.')
  if ((a.company === undefined) === (a.tier === undefined))
    fail(400, 'Choose a size or enter your company measures.')
  if (a.company?.revenue !== undefined && ![0, ...p.bounds[0]].includes(a.company.revenue))
    fail(400, 'Choose a listed revenue range.')
  const used = dimensions.filter((k) => a.company?.[k] !== undefined)
  if (a.company && used.length < Math.max(2, p.minimumInputs))
    fail(400, 'Provide at least ' + Math.max(2, p.minimumInputs) + ' measures.')
  const c =
    a.company ??
    Object.fromEntries(
      dimensions.map((k, i) => [k, a.tier ? p.bounds[i][a.tier - 1] : i === 0 ? 0 : 1]),
    )
  if (p.offer.release && !a.design) fail(400, 'Please complete the feature questionnaire.')
  if (a.design && (!p.offer.release || a.investment !== undefined || a.answers.some(Boolean)))
    fail(400, 'Use only feature selections for this estimate.')
  const category = a.design || a.solution === null ? null : p.offer.solutions[a.solution]
  if (!a.design && a.solution !== null && !category) fail(400, 'Choose an available solution.')
  const ratings = a.answers.map((v) => v || 1)
  const q = quote(
    {
      ...blank,
      company: c,
      ratings,
      inHours: !!a.design,
      researchAdjustment: category?.scopeAdjustment ?? 0,
      researchCost: category?.researchCost ?? 0,
    },
    p,
    version,
  )
  const { tier, level, research } = q
  const scale = (v: number) => commercialPrice(v, q.size!, q.complexityMultiplier)
  const proposal = a.design ? build(p, tier, q.size!, a.design, a.company?.users) : null
  const release = proposal?.public
  const floor = proposal
    ? proposal.floor
    : category
      ? floorPrice(category.deliveryCost ?? 0, p.developmentMargin)
      : 0
  const low = release ? release.gross : category ? Math.max(scale(category.low), floor) : null
  const high = release
    ? release.gross
    : category?.high
      ? Math.max(scale(category.high), floor)
      : null
  if (
    a.investment !== undefined &&
    (low === null || a.investment < low || (high !== null && a.investment > high))
  )
    fail(400, 'Choose an investment inside the estimated range.')
  const gross = a.investment ?? low
  const eligible = creditCap(p, research)
  const totals = ownership.map((_, i) => {
    const discount = release?.eligible[i] ? release.discounts[i] : 0
    const ok = !release || release.eligible[i]
    const applied =
      gross !== null && a.credit && ok
        ? Math.min(
            eligible,
            a.creditLimit ?? eligible,
            Math.max(0, money(new D(gross).sub(discount).sub(floor))),
          )
        : 0
    const balance = gross === null || !ok ? null : money(new D(gross).sub(applied).sub(discount))
    return {
      applied,
      discount,
      balance,
      initial: balance === null ? null : money(D.add(research, balance)),
    }
  })
  const { applied, discount, balance, initial } = totals[a.plan]
  const schedule =
    gross === null || balance === null
      ? []
      : allocate(gross, applied, discount, p.milestones).map((r, i) => ({
          ...r,
          name: milestones[i],
          trigger: triggers[i],
        }))
  const options = ownership.map((_, i) => ({
    ...operating(p, tier, i, a, totals[i].initial),
    ...totals[i],
    commitment: a.design?.contract && i ? annual(recurringQuote(p, tier, i - 1).monthly) : 0,
  }))
  const chosen = options[a.plan]
  const difference = options.map((v) =>
    chosen.oneTime === null || v.oneTime === null
      ? null
      : money(D.sub(v.comparison[a.years - 1].cost, chosen.comparison[a.years - 1].cost)),
  )
  const summary = {
    version,
    preview,
    tier,
    classification: tiers[tier],
    used,
    release,
    discount,
    solution: release
      ? release.answers.Products
      : (category?.name ?? 'Custom or Unclassified Project'),
    included: category?.included,
    complexity: release ? 'Initial release' : levels[level],
    low,
    high,
    gross,
    research,
    eligible,
    applied,
    balance,
    initial,
    schedule,
    options,
    difference,
    services: table(p, tier),
    extras: extras(p, tier),
    selection: a,
  }
  return {
    ...summary,
    reference: 'OAH-' + version + '-' + digest(JSON.stringify(summary)).slice(0, 10).toUpperCase(),
  }
}
export type Calculation = ReturnType<typeof calculate>
export const disclaimer =
  'This document is a preliminary estimate based on the information provided. Final pricing is confirmed following an agreed assessment of project requirements.'
export const scaleNames = [
  'Not sure',
  'None / basic',
  'Limited',
  'Standard',
  'Advanced',
  'Extensive',
]
export function scheduleText(rows: ReturnType<typeof allocate>) {
  return rows
    .map(
      (r, i) =>
        milestones[i] +
        ' (' +
        r.percent +
        '%) · ' +
        triggers[i] +
        '\nGross ' +
        usd(r.gross) +
        '   Credit ' +
        usd(r.credit) +
        '   Discount ' +
        usd(r.discount) +
        '   Due ' +
        usd(r.due) +
        '   Balance ' +
        usd(r.remaining),
    )
    .join('\n\n')
}
export function rangeText(r: Calculation) {
  return r.low === null
    ? 'Scope assessment required'
    : r.high === null
      ? 'From ' + usd(r.low)
      : usd(r.low) + ' to ' + usd(r.high)
}
