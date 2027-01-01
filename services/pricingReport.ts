import { document } from './pdf'
import { usd } from '../shared/comparison'
import { commercialLabels } from './offering'
import { pending, type Catalog } from './pricingPolicy'
import {
  type Calculation,
  disclaimer,
  expenseLabels,
  questions,
  scheduleText,
  scaleNames,
  rangeText,
} from './publicPricing'

export function reportLines(p: Catalog, r: Calculation, date = new Date()) {
  const a = r.selection
  const cost = (v: number | null | undefined) => (v == null ? pending : usd(v))
  const lines: [string, string][] = [
    [
      r.reference + '   /   ' + date.toISOString().slice(0, 10) + '   /   Policy v' + r.version,
      (r.preview ? 'LOCAL PREVIEW. Proposed prices are awaiting approval. ' : '') + disclaimer,
    ],
    [
      r.classification + '   /   ' + r.complexity + '   /   ' + r.options[a.plan].name,
      r.solution +
        '. ' +
        rangeText(r) +
        '. ' +
        (r.included || 'Confirm features during assessment.') +
        '\n' +
        (a.company
          ? Object.entries(a.company)
              .map(([k, v]) => k + ' ' + (k === 'revenue' ? 'range starting at ' + usd(v!) : v))
              .join('   /   ')
          : 'Manual company size selection.'),
    ],
    [
      'Selected option · known costs',
      r.options[a.plan].name +
        '   /   ' +
        cost(r.options[a.plan].oah) +
        ' per month to OAH   /   ' +
        cost(r.options[a.plan].oneTime) +
        ' one-time with extras\nFirst year ' +
        cost(r.options[a.plan].comparison[0]?.cost) +
        '    Five years ' +
        cost(r.options[a.plan].comparison[4]?.cost) +
        '    Before taxes and unpriced items.',
    ],
    [
      'Project assumptions',
      questions
        .map(
          (q, i) =>
            q +
            ' · ' +
            (i === 0 ? ['Not sure', 'One', 'Two', 'Three', 'Four', 'Five or more'] : scaleNames)[
              a.answers[i]
            ],
        )
        .join('\n') +
        '\nUncertain requirements use baseline scope. A single category covers overlapping functions.',
    ],
    [
      'Consultation and research',
      p.consultationMinutes +
        ' minutes · $0. Research from ' +
        usd(r.research) +
        '. Proposal included · $0 extra. ' +
        (p.offer.terms.researchDue || pending) +
        '\nResearch includes interviews, workflow and financial analysis, alternatives and a proposal. Keep paid findings if you decline development.',
    ],
    [
      'Implementation and credit',
      'Selected investment ' +
        cost(r.gross) +
        ' · Eligible credit up to ' +
        usd(r.eligible) +
        ' within ' +
        p.creditDays +
        ' days of payment. Applied ' +
        usd(r.applied) +
        ' · Remaining ' +
        cost(r.balance) +
        ' · Combined OAH one-time ' +
        cost(r.initial) +
        '. Subject to payment, eligibility and agreement.',
    ],
    ['Payment schedule', r.schedule.length ? scheduleText(r.schedule) : 'Set after scoping.'],
    [
      'Financial assumptions',
      Object.entries(expenseLabels)
        .map(([k, v]) => v + ' · ' + cost(a[k as keyof typeof expenseLabels]))
        .join('\n') +
        '\nMonthly hours requested ' +
        a.extraHours +
        ', managed storage ' +
        a.storage +
        ' GB, transfer ' +
        a.bandwidth +
        ' GB. Current software per month ' +
        cost(a.current) +
        '. Annual increases for current software ' +
        a.increase +
        '%, operating costs ' +
        a.escalation +
        '%. Comparison period ' +
        a.years +
        ' years.',
    ],
    [
      'Known costs only',
      'USD before applicable taxes. Annual rates show a full year of service. Future development falls at month 12. Monthly engineering excludes warranty work and assumes steady demand without banked hours. Customer-managed hosting applies to independent and client hosted plans. Internal maintenance applies only to independence. Unpriced items require review and are excluded, never assumed free.',
    ],
  ]
  if (r.release && a.design) {
    const b = r.release
    lines[3] = [
      'Selected functionality',
      Object.entries(b.answers)
        .filter(([, v]) => v != null)
        .map(([k, v]) => k + ' · ' + v)
        .join('\n'),
    ]
    lines.splice(
      4,
      0,
      [
        'Initial release · ceiling ' + usd(b.ceiling),
        b.items
          .map(
            (v) =>
              v.name +
              (v.supports.length ? ' (needed for ' + v.supports.join(', ') + ')' : '') +
              ' · ' +
              v.count +
              ' × ' +
              usd(v.unit) +
              ' = ' +
              usd(v.amount) +
              ' ' +
              v.scope,
          )
          .join('\n') +
          '\nBaseline ' +
          usd(b.subtotal) +
          ' · Size-adjusted ' +
          cost(b.gross) +
          ' · Discount ' +
          usd(r.discount) +
          '\nDeferred or to assess · ' +
          [...b.deferred, ...b.review].join(', '),
      ],
      [
        'Recommended · ' + r.options[b.recommendation].name,
        b.why +
          ' ' +
          b.assessment +
          ' Qualifying releases include 30 days of development and 30 days of refinement after payment, access, scope, architecture and capacity confirmation. OAH recurring service is modeled from day 61. App store approvals are separate.',
      ],
    )
  }
  for (const option of r.options) {
    lines.push([
      option.name,
      (r.release
        ? 'Minimum service commitment ' +
          usd(option.commitment) +
          ' · Discount ' +
          usd(option.discount) +
          ' · Credit ' +
          usd(option.applied) +
          '\n'
        : '') +
        'One-time with external costs ' +
        cost(option.oneTime) +
        ' · External setup and other one-time costs ' +
        cost(option.oneTimeExtras) +
        '\nBase OAH ' +
        usd(option.monthly) +
        '/month · ' +
        usd(option.annual) +
        '/year. Extra engineering ' +
        usd(option.engineering) +
        ', storage ' +
        cost(option.disk) +
        ', transfer ' +
        cost(option.transfer) +
        ' per month.' +
        '\nOAH with extras ' +
        usd(option.oah) +
        '/month · ' +
        usd(option.oahAnnual) +
        '/year. ' +
        (option.externalMonthly === null
          ? 'External monthly and annual costs still need assessment.'
          : 'Entered external costs ' +
            usd(option.externalMonthly) +
            '/month · ' +
            cost(option.externalAnnual) +
            '/year.') +
        '\nOperating subtotal ' +
        usd(option.total) +
        '/month · ' +
        usd(option.annualTotal) +
        '/year.' +
        '\n' +
        (option.comparison.length
          ? option.comparison
              .filter((v) => [1, 3, 5, 10].includes(v.year))
              .map(
                (v) =>
                  'Year ' +
                  v.year +
                  '     OAH ' +
                  usd(v.oah) +
                  '     With expenses ' +
                  usd(v.cost) +
                  (v.current === null ? '' : '     Current ' + usd(v.current)),
              )
              .join('\n')
          : 'No cumulative total until development is scoped.') +
        (option.unknown.length ? '\nUnresolved · ' + option.unknown.join(', ') : ''),
    ])
  }
  lines.push([
    'Service allowances',
    'Complete Independence / Client Hosted / Fully Managed. $0 in recurring OAH charges does not cover external costs. All options include the agreed handover.',
  ])
  const grouped = new Map<string, string[]>()
  function group(label: string, detail: string) {
    grouped.set(detail, [...(grouped.get(detail) ?? []), label])
  }
  for (const [k, values] of Object.entries(r.services))
    group(
      k,
      new Set(values).size === 1
        ? values[0]
        : values.map((v, i) => r.options[i].name + ' · ' + v).join(' / '),
    )
  for (const [detail, items] of grouped) lines.push([items.join(', '), detail])
  grouped.clear()
  for (const row of r.extras)
    group(
      row.name,
      row.handling === 'Review'
        ? 'Rate, allowance and billing terms pending. Additional work requires approval.'
        : [
            'Allowance ' + (row.allowance || pending),
            row.unit || pending,
            row.method || pending,
            row.trigger || pending,
            row.handling,
            row.approval,
          ].join(' · '),
    )
  for (const [detail, items] of grouped)
    lines.push(['Additional charges · ' + items.join(', '), detail])
  grouped.clear()
  for (const [k, v] of Object.entries(p.offer.terms))
    group(commercialLabels[k as keyof typeof commercialLabels], v || pending)
  for (const [detail, items] of grouped) lines.push([items.join(', '), detail])
  lines.push([
    'Next steps',
    'Request a free consultation at /start. Confirm scope, ongoing services, taxes and exclusions before signing. Additional work requires authorization.',
  ])
  return lines
}
export const pricingPdf = (p: Catalog, r: Calculation) =>
  document('Personalized investment estimate', reportLines(p, r))
