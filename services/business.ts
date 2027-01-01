import { DateTime } from 'luxon'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { Control, records } from '../models/operations'
import { fail } from '../middleware/security'
import { compare, assumptions } from '../shared/comparison'
import { money } from './pricingEngine'
import { Decimal as D } from 'decimal.js'
import { ends, stages } from './features'
export const zone = () => process.env.BILLING_TIMEZONE || 'America/New_York'
export const today = (now = new Date()) => DateTime.fromJSDate(now, { zone: zone() }).toISODate()!
export const add = (date: string, days: number, months = 0) =>
  DateTime.fromISO(date, { zone: zone() }).plus({ months, days }).toISODate()!
export function timeline(start: string) {
  return {
    start,
    finish: add(start, 29),
    refinement: add(start, 59),
    billing: add(start, 60),
    steps: stages.map((name, i) => ({ name, due: add(start, ends[i] - 1) })),
  }
}
export const cash = z.number().min(0).max(1e7).multipleOf(0.01)
const source = z.object({
  period: z.string().min(1).max(80),
  url: z.url().startsWith('https://'),
  reviewed: z.iso.date(),
})
const labels = [
  'Software developer',
  'Quality assurance',
  'Systems administrator',
  'Systems analyst',
  'Information security analyst',
]
const wage = [71.2, 53.6, 49.85, 55.1, 63.71],
  salary = [148100, 111490, 103680, 114610, 132510]
export const defaults = {
  zone: 'America/New_York',
  open: 9,
  close: 17,
  holidays: [] as string[],
  verified: false,
  reminders: [-3, 0, 3, 7, 14],
  response: [30, 120, 240, 480],
  resolution: [240, 1440, 960, 2400],
  escalate: 30,
  capacity: 0,
  availability: 99.9,
  monitorMinutes: 1,
  backupDays: 30,
  operationalReview: false,
  benchmarks: {
    jobs: labels.map((name, i) => ({
      name,
      hourly: wage[i],
      annual: salary[i],
      period: 'May 2025',
      url: 'https://www.bls.gov/news.release/ocwage.t01.htm',
      reviewed: '2027-01-01',
    })),
    benefits: {
      period: 'September 2026 · private industry',
      url: 'https://www.bls.gov/news.release/ecec.t01.htm',
      reviewed: '2027-01-01',
      share: 30,
    },
  },
}
export const settingsSchema = z
  .object({
    zone: z.string().refine((v) => DateTime.now().setZone(v).isValid),
    open: z.int().min(0).max(23),
    close: z.int().min(1).max(24),
    holidays: z.array(z.iso.date()).max(366),
    verified: z.boolean(),
    operationalReview: z.boolean(),
    capacity: cash,
    availability: cash.max(100),
    monitorMinutes: z.int().positive(),
    backupDays: z.int().positive(),
    reminders: z.array(z.int().min(-90).max(365)).max(15),
    response: z.array(z.int().positive().max(60000)).length(4),
    resolution: z.array(z.int().positive().max(60000)).length(4),
    escalate: z.int().nonnegative().max(60000),
    benchmarks: z.object({
      jobs: z
        .array(source.extend({ name: z.string().min(1), hourly: cash, annual: cash }))
        .length(5),
      benefits: source.extend({ share: cash.max(99) }),
    }),
  })
  .refine((v) => v.open < v.close && v.response.every((n, i) => n <= v.resolution[i]))
export async function settings(): Promise<typeof defaults> {
  return (await Control.findOne({ key: 'operations' }))?.value ?? defaults
}
export function sla(now: Date, priority: number, s = defaults) {
  function due(minutes: number) {
    let d = DateTime.fromJSDate(now, { zone: s.zone })
    if (priority < 3) return d.plus({ minutes }).toJSDate()
    while (minutes > 0) {
      if (d.weekday > 5 || s.holidays.includes(d.toISODate()!) || d.hour >= s.close) {
        d = d.plus({ days: 1 }).startOf('day')
        continue
      }
      const start = d.startOf('day').plus({ hours: s.open })
      if (d < start) d = start
      const available = d.startOf('day').plus({ hours: s.close }).diff(d, 'minutes').minutes
      const step = Math.min(minutes, available)
      d = d.plus({ minutes: step })
      minutes -= step
    }
    return d.toJSDate()
  }
  const response = due(s.response[priority - 1])
  return {
    responseDue: response,
    resolveDue: due(s.resolution[priority - 1]),
    escalateAt: new Date(+response - s.escalate * 60000),
  }
}
export async function locked<T>(key: string, fn: () => Promise<T>, once = false) {
  const lease = randomUUID()
  await Control.updateOne({ key }, { $setOnInsert: { key } }, { upsert: true })
  const row = await Control.findOneAndUpdate(
    {
      key,
      done: { $ne: true },
      $or: [{ locked: { $exists: false } }, { locked: { $lte: new Date() } }],
    },
    { locked: new Date(Date.now() + 120000), lease },
  )
  if (!row) {
    if (once && (await Control.exists({ key, done: true }))) return
    fail(423, 'Already being processed. Please retry.')
  }
  const heartbeat = setInterval(() => {
    void Control.updateOne(
      { key, lease },
      { $set: { locked: new Date(Date.now() + 120000) } },
    ).catch(() => console.warn('Could not renew job lease.'))
  }, 45000)
  heartbeat.unref()
  let done = false
  try {
    const r = await fn()
    done = once
    return r
  } finally {
    clearInterval(heartbeat)
    await Control.updateOne({ key, lease }, { $set: { done }, $unset: { locked: 1, lease: 1 } })
  }
}
export function record(
  type: string,
  org: string,
  name: string,
  fields: any,
  actor: string,
  key?: string,
  description = '',
) {
  return records[type].create({
    org,
    name,
    description,
    internal: '',
    fields,
    createdBy: actor,
    revision: 1,
    archived: false,
    shared: true,
    key,
  })
}
export function alternatives(input: unknown) {
  const a = z
    .object({
      base: assumptions,
      hourly: cash,
      hours: cash,
      benefits: cash.max(99),
      management: cash,
      infrastructure: cash,
      outsourced: cash,
      setup: cash,
    })
    .parse(input)
  const wages = money(D.mul(a.hourly, a.hours)),
    loaded = money(new D(wages).div(new D(1).sub(D.div(a.benefits, 100))))
  const hiring = money(D.sum(loaded, a.management, a.infrastructure))
  const agency = money(D.sum(a.outsourced, a.management, a.infrastructure))
  const models = [
    compare(a.base),
    ...[hiring, agency].map((monthly, i) =>
      compare({
        ...a.base,
        monthly,
        growth: 0,
        increase: 0,
        annual: 0,
        implementation: 0,
        maintenance: monthly,
        hosting: 0,
        delay: 0,
        migration: 0,
        future: 0,
        operatingIncrease: 0,
        labor: 0,
        discount: 0,
        ...(i ? { implementation: a.setup } : {}),
      }),
    ),
  ]
  const base = models[0]
  const costs = [
    base.annual.map((r) => r.buy),
    ...models.slice(1).map((m) => m.annual.map((r) => r.build)),
    base.annual.map((r) => r.build),
  ]
  return {
    wages,
    benefits: money(D.sub(loaded, wages)),
    loaded,
    hiring,
    agency,
    rows: costs.map((list, i) => {
      const expense = list[a.base.years - 1],
        saving = money(D.sub(expense, base.build))
      const crossing =
        i === 0
          ? compare({ ...a.base, labor: 0 }).breakEven
          : i === 3
            ? null
            : compare(
                {
                  ...a.base,
                  monthly: i === 1 ? hiring : agency,
                  annual: 0,
                  increase: 0,
                  growth: 0,
                  labor: 0,
                },
                i === 2 ? a.setup : 0,
              ).breakEven
      return {
        list,
        saving,
        roi: base.build ? money(D.div(saving, base.build).mul(100)) : null,
        crossing,
      }
    }),
  }
}
