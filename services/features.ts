import { z } from 'zod'
export const names = [
  'Informational website',
  'Business application',
  'Customer portal',
  'Employee portal',
  'Mobile application',
  'Desktop application',
  'Administrative dashboard',
  'Authentication',
  'User permissions',
  'Database',
  'Backend processing',
  'File management',
  'Reporting',
  'Interactive analytics',
  'Notifications',
  'Payment integration',
  'Scheduling',
  'External integration',
  'Data migration',
  'Automation workflow',
  'Additional language',
  'AI assistant',
  'AI document extraction',
  'AI knowledge search',
  'Machine learning forecasting',
  'Anomaly detection',
  'Optimization engine',
  'Private AI deployment',
]
const baseline = [
  300, 600, 400, 400, 1000, 800, 350, 150, 150, 300, 350, 150, 200, 300, 150, 250, 300, 300, 200,
  250, 150, 400, 500, 600, 750, 600, 800, 1000,
]
export const factors = [
  'Application complexity',
  'Maintenance workload',
  'Business criticality',
  'Integrations',
  'Infrastructure',
  'Support availability',
  'Expected users',
  'Departments',
  'Data volume',
]
export const reserves = [
  'Research',
  'Meetings and project management',
  'Testing',
  'Refinement',
  'Warranty',
  'Launch hosting, monitoring and backups',
  'Contractors and support',
  'Processing expenses',
]
export const products = [
  'Website',
  'Web application',
  'Customer portal',
  'Employee portal',
  'Mobile application',
  'Desktop application',
  'Business automation',
  'Analytics dashboard',
  'Artificial intelligence solution',
  'Other',
  "I'm not sure",
]
export const functions = [
  'User accounts and login',
  'Different user permissions',
  'Administrative controls',
  'Store business information',
  'Perform calculations',
  'Upload and manage files',
  'Generate reports',
  'Interactive charts',
  'Accept payments',
  'Appointment scheduling',
  'Resource management',
  'Automatic notifications',
  'Connect existing systems',
  'Import existing records',
  'Automate repetitive tasks',
  'Multiple languages',
]
export const specials = [
  [
    'Android',
    'iPhone',
    'Both',
    'GPS',
    'Camera',
    'Offline access',
    'Push notifications',
    'App store publishing',
  ],
  [
    'Windows',
    'macOS',
    'Both',
    'Local storage',
    'Centralized synchronization',
    'Hardware integration',
  ],
  [
    'AI assistant',
    'Document extraction',
    'Knowledge search',
    'Forecasting',
    'Anomaly detection',
    'Optimization',
    'Private AI deployment',
  ],
]
export const management = [
  'Dedicated technology staff?',
  'Existing hosting infrastructure?',
  'Who manages updates?',
  'Who manages backups?',
  'Who resolves technical problems?',
  'How important is continuous availability?',
  'How often do you need changes?',
  'Prefer complete independence?',
]
export const choices = management.map((_, i) => [
  "I'm not sure",
  ...([0, 1, 7].includes(i)
    ? ['Yes', 'No']
    : i === 5
      ? ['Flexible', 'Important', 'Critical']
      : i === 6
        ? ['Occasionally', 'Monthly', 'Weekly']
        : ['Our team', 'Old Alex Hub']),
])
export const stages = [
  'Architecture, workflows and design',
  'Core development',
  'Integrations and functionality',
  'Testing and user acceptance',
  'Release and training',
  'Included refinement',
]
export const ends = [5, 15, 23, 27, 30, 60]
const amount = z.number().min(0).max(1e6).multipleOf(0.01)
export const releaseSchema = z.object({
  ceilings: z.array(amount.positive()).length(6),
  researchPercent: amount.max(100),
  discounts: z.array(amount.max(100)).length(2),
  preferred: amount.max(100).nullable(),
  weights: z.array(amount.max(100)).length(9),
  capacity: amount.nullable(),
  reserve: z.array(amount.nullable()).length(reserves.length),
  items: z
    .array(
      z.object({
        price: amount.positive(),
        scope: z.string().trim().max(240),
        hours: amount.nullable(),
      }),
    )
    .length(names.length),
})
export function releaseTemplate(): z.infer<typeof releaseSchema> {
  return {
    ceilings: [2000, 3500, 5000, 7500, 10000, 12000],
    researchPercent: 5,
    discounts: [10, 20],
    preferred: null,
    weights: [20, 20, 15, 10, 10, 10, 5, 5, 5],
    capacity: null,
    reserve: reserves.map(() => null),
    items: baseline.map((price) => ({ price, scope: '', hours: null })),
  }
}
const pick = (n: number) =>
  z
    .array(z.number().int().min(0).lt(n))
    .max(n)
    .refine((v) => v.length === new Set(v).size)
const count = z.number().int().positive().max(1e6)
export const design = z
  .strictObject({
    eligibility: z.literal('None of the above'),
    departments: count.optional(),
    products: pick(products.length).min(1),
    functions: pick(functions.length),
    mobile: pick(8),
    desktop: pick(6),
    ai: pick(7),
    workflows: count.max(100).optional(),
    systems: count.max(100).optional(),
    languages: count.max(100).optional(),
    volume: count.optional(),
    frequency: z.enum(['Not sure', 'On demand', 'Daily', 'Hourly', 'Continuous']).optional(),
    management: z
      .array(z.number().int().min(0).max(3))
      .length(8)
      .refine((a) => a.every((v, i) => v < choices[i].length)),
    contract: z.boolean(),
  })
  .refine(
    (d) => [d.mobile, d.desktop].every((v) => v.filter((x) => x <= 2).length <= 1),
    'Choose one platform option per device type.',
  )
export type Design = z.infer<typeof design>
export const example: Design = {
  eligibility: 'None of the above',
  products: [1],
  functions: [],
  mobile: [],
  desktop: [],
  ai: [],
  management: Array(8).fill(0),
  contract: false,
}
export function describe(d: Design) {
  return {
    Products: d.products.map((i) => products[i]).join(', '),
    Functionality: d.functions.map((i) => functions[i]).join(', ') || 'None specified',
    ...Object.fromEntries(
      [d.mobile, d.desktop, d.ai].map((list, i) => [
        ['Mobile', 'Desktop', 'AI'][i],
        list.map((n) => specials[i][n]).join(', ') || 'None specified',
      ]),
    ),
    Departments: d.departments,
    Workflows: d.workflows,
    Systems: d.systems,
    Languages: d.languages,
    Volume: d.volume,
    Frequency: d.frequency,
    ...Object.fromEntries(management.map((q, i) => [q, choices[i][d.management[i]]])),
  }
}
