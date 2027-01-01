import { releaseSchema } from './features'
import { z } from 'zod'

const amount = z.number().min(0).max(1e7).multipleOf(0.01)
const text = z.string().trim().max(500)
export const commercialLabels = {
  researchDue: 'Research payment due',
  milestoneDue: 'Milestone due dates',
  billing: 'Recurring billing starts',
  cancellation: 'Cancellation notice, fees and access',
  migration: 'Migration and transition charges',
  renewal: 'Renewals',
  adjustments: 'Price adjustments',
  tax: 'Tax treatment',
  vendors: 'Third-party payments, pass-throughs and management fees',
  training: 'Employee training',
  warranty: 'Defect warranty coverage',
  switching: 'Switching plans',
  credit: 'Research credit requirements',
  engineering: 'Independent engineering availability and billing',
  export: 'Handover and data export',
}
export const extraLabels = {
  backup: 'Additional backup storage',
  compute: 'Increased computing capacity',
  api: 'Third-party API calls',
  email: 'Email delivery',
  phone: 'SMS and telephone',
  domain: 'Domain registration',
  licenses: 'Commercial licenses',
  integrations: 'Additional integrations',
  training: 'Additional training',
  migration: 'Historical data migration',
  emergency: 'Emergency support',
  afterHours: 'After-hours engineering',
  expedite: 'Expedited delivery',
  travel: 'Travel expenses',
  export: 'Data export assistance',
  transition: 'Provider migration assistance',
  features: 'New features',
  management: 'Third-party management charges',
  tax: 'Applicable taxes',
}
const record = <K extends string, V>(labels: Record<K, string>, make: () => V) =>
  Object.fromEntries(Object.keys(labels).map((k) => [k, make()])) as Record<K, V>
const service = z.object({
  hours: amount,
  additional: amount,
  increment: amount.nullable(),
  rollover: text,
  storage: amount.nullable(),
  transfer: amount.nullable(),
  storageRate: amount.nullable(),
  transferRate: amount.nullable(),
  backup: text,
  ssl: text,
  recovery: text,
  capacity: text,
  availability: text,
  response: text,
  retention: text,
  monitoring: text,
  overages: text,
  costs: z.array(amount.nullable()).length(9),
})
const extra = z.object({
  allowance: text,
  unit: text,
  method: text,
  trigger: text,
  handling: z.enum(['Review', 'Included', 'Direct', 'Pass-through', 'OAH', 'Tax']),
})
export const offeringSchema = z.object({
  release: releaseSchema.optional(),
  creditPercent: amount.max(100),
  independentRate: amount,
  independentIncrement: amount.nullable(),
  terms: z.object(record(commercialLabels, () => text)),
  extras: z.object(record(extraLabels, () => extra)),
  reviewed: z.boolean(),
  services: z.array(z.array(service).length(6)).length(2),
  solutions: z
    .array(
      z.object({
        name: text.min(1),
        low: amount.positive(),
        high: amount.positive().nullable(),
        included: text,
        assumptions: text,
        deliveryCost: amount.nullable(),
        researchCost: amount.nullable(),
        scopeAdjustment: amount,
      }),
    )
    .min(1)
    .max(30),
})
export type Offering = z.infer<typeof offeringSchema>
const categories: [string, number, number | null][] = [
  ['Business Process Automation', 2500, 7500],
  ['Business Intelligence and Analytics', 5000, 15000],
  ['System Integration', 5000, 20000],
  ['Custom Business Application', 10000, 35000],
  ['Operational Management Platform', 25000, 100000],
  ['Enterprise Technology Platform', 100000, null],
]
export function template(
  plans: {
    hours: number
    additional: number
    specification: string
    availability: string
    response: string
    retention: string
    monitoring: string
    overages: string
  }[],
): Offering {
  return {
    creditPercent: 100,
    independentRate: 125,
    independentIncrement: null,
    reviewed: false,
    terms: record(commercialLabels, () => ''),
    extras: record(extraLabels, () => ({
      allowance: '',
      unit: '',
      method: '',
      trigger: '',
      handling: 'Review' as const,
    })),
    solutions: categories.map(([name, low, high]) => ({
      name,
      low,
      high,
      included: '',
      assumptions: '',
      deliveryCost: null,
      researchCost: null,
      scopeAdjustment: 0,
    })),
    services: plans.map((p) =>
      Array.from({ length: 6 }, () => ({
        hours: p.hours,
        additional: p.additional,
        increment: null,
        rollover: '',
        storage: null,
        transfer: null,
        storageRate: null,
        transferRate: null,
        backup: '',
        ssl: '',
        recovery: '',
        capacity: p.specification,
        availability: p.availability,
        response: p.response,
        retention: p.retention,
        monitoring: p.monitoring,
        overages: p.overages,
        costs: Array(9).fill(null),
      })),
    ),
  }
}
