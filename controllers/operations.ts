import { locked, settings } from '../services/business'
import { serviceHours, settlement, nextNumber, sendBill, receipt } from '../services/billing'
import { notify } from '../services/mail'
import { fail } from '../middleware/security'
import type { RequestHandler } from 'express'
import { records } from '../models/operations'
import { Decimal as D } from 'decimal.js'
import { z } from 'zod'
import { modules, recordSchema } from '../shared/operations'
import { Organization, Lead, audit } from '../models/index'
import { Proposal, Scenario } from '../models/pricing'
import { id } from '../middleware/security'
const kind = z.string().refine((v) => Object.hasOwn(modules, v))
export const sum = (rows: any[], k: string) =>
  rows.reduce((s, r) => s.add(r[k] || 0), new D(0)).toNumber()
export const paymentStatus = settlement
export const listRecords: RequestHandler = async (req, res) => {
  const type = kind.parse(req.params.type)
  const org = id.optional().parse(req.query.org)
  const page = z.coerce.number().int().positive().max(10000).default(1).parse(req.query.page)
  const rows = await records[type]
    .find({ archived: false, ...(org ? { org } : {}) })
    .sort({ createdAt: -1 })
    .skip(100 * (page - 1))
    .limit(100)
  res.json(
    await Promise.all(
      rows.map(async (r) => ({
        ...r.toObject(),
        billing: r.billing
          ? { intent: !!r.billing.intent, state: r.billing.state, enabled: r.billing.enabled }
          : undefined,
        ...(type === 'Invoices' ? await paymentStatus(r) : {}),
      })),
    ),
  )
}
export const saveRecord: RequestHandler = async (req, res) => {
  const type = kind.parse(req.params.type)
  const org = id.parse(req.body.org)
  await Organization.findById(org).orFail()
  const { name, description, internal, shared, ...fields } = recordSchema(type).parse(req.body)
  for (const [k, v] of Object.entries(modules[type]))
    if (fields[k] && (v === 'Scenario' || records[v])) {
      const related = v === 'Scenario' ? Scenario : records[v]
      await related
        .findOne({ _id: fields[k], org, ...(v === 'Scenario' ? {} : { archived: false }) })
        .orFail()
    }
  const actor = res.locals.user.id
  if (
    req.body.id &&
    (['Invoices', 'Payments'].includes(type) ||
      (await records[type].exists({ _id: id.parse(req.body.id), key: { $exists: true } })))
  )
    fail(422, 'Use the dedicated project or billing controls for managed records.')
  const save = async () => {
    if (type === 'Payments') {
      const inv = await records.Invoices.findOne({
        _id: fields.invoice,
        org,
        archived: false,
      }).orFail()
      if (
        (inv.number && inv.key) ||
        inv.billing?.attempt ||
        inv.billing?.intent ||
        inv.fields.cancelled ||
        !Number(fields.amount) ||
        Number(fields.amount) > (await settlement(inv)).balance
      )
        fail(422, 'Record payment from Finance for this invoice.')
    }
    const update = {
      ...(type === 'Invoices' ? { number: await nextNumber() } : {}),
      name,
      description,
      internal,
      shared,
      fields,
      org,
      updatedBy: actor,
    }
    const row = req.body.id
      ? await records[type]
          .findOneAndUpdate(
            {
              _id: id.parse(req.body.id),
              org,
              revision: z.number().int().parse(req.body.revision),
            },
            { $set: update, $inc: { revision: 1 } },
            { returnDocument: 'after' },
          )
          .orFail()
      : await records[type].create({ ...update, createdBy: actor, archived: false, revision: 1 })
    return row
  }
  const row = type === 'Payments' ? await locked('invoice:' + fields.invoice, save) : await save()
  await audit(actor, type + ' saved', row.id, org)
  if (type === 'Invoices' && shared) await sendBill(row)
  if (type === 'Payments' && shared) {
    const inv = await records.Invoices.findById(fields.invoice)
    if (inv?.shared) await receipt(inv, row)
  }
  if (type === 'Projects' && shared)
    await notify(
      org,
      'Project update',
      name + ' · ' + description,
      'update:' + row.id + ':' + row.revision,
    )
  res.json(row)
}
export const archiveRecord: RequestHandler = async (req, res) => {
  const type = kind.parse(req.params.type)
  if (
    ['Payments', 'Invoices'].includes(type) ||
    (await records[type].exists({ _id: id.parse(req.params.id), key: { $exists: true } }))
  )
    fail(422, 'Use dedicated record controls.')
  const record = await records[type]
    .findByIdAndUpdate(id.parse(req.params.id), {
      archived: true,
      shared: false,
      updatedBy: res.locals.user.id,
    })
    .orFail()
  await audit(res.locals.user.id, type + ' archived', record.id)
  res.json({ ok: true })
}
const percent = (a: number, b: number) =>
  b ? new D(a).mul(100).div(b).toDecimalPlaces(2).toNumber() : null
export const metrics: RequestHandler = async (req, res) => {
  const from = z.iso
      .date()
      .optional()
      .parse(req.query.since || undefined),
    to = z.iso
      .date()
      .optional()
      .parse(req.query.until || undefined)
  const dates = {
    createdAt: {
      $gte: new Date(from || 0),
      $lt: to ? new Date(Date.parse(to) + 86400000) : new Date(Date.now() + 1),
    },
  }
  const all: Record<string, any[]> = {}
  await Promise.all(
    Object.entries(records).map(async ([type, m]) => {
      all[type] = (await m.find({ ...dates, archived: false })).map((r) => ({
        id: r.id,
        org: r.org,
        name: r.name,
        ...r.fields,
      }))
    }),
  )
  const [proposals, leads] = await Promise.all([
    Proposal.find(dates),
    Lead.find({ ...dates, stage: 'Won' }),
  ])
  const maintenance = all['Maintenance Agreements'].filter((r) => r.status === 'Active'),
    hosting = all['Hosting Accounts'].filter((r) => r.status === 'Active')
  await Promise.all(
    maintenance.map(async (row) => {
      if (row.anchor) row.used = await serviceHours({ org: row.org, fields: row })
    }),
  )
  const capacity = (await settings()).capacity
  const mrr = sum([...maintenance, ...hosting], 'monthly')
  const projects = await Promise.all(
    all.Projects.map(async (p) => {
      const time = all['Time Entries'].filter((t) => t.project === p.id)
      const costs = [...time, ...all.Expenses.filter((t) => t.project === p.id)]
      const actual = sum(costs, 'cost')
      const scenario = p.scenario ? await Scenario.findById(p.scenario) : null
      const q = scenario?.snapshot
      return {
        project: p.name,
        estimatedHours: q ? D.sum(...q.input.hours).toNumber() : null,
        hours: sum(time, 'hours'),
        estimatedCost: q?.cost,
        cost: costs.length ? actual : null,
        selling: p.price,
        proposed: q?.payable,
        discount: q?.input.discount,
        estimatedProfit: q?.profit,
        actualProfit: costs.length ? new D(p.price).sub(actual).toNumber() : null,
        actualMargin: costs.length ? percent(new D(p.price).sub(actual).toNumber(), p.price) : null,
        companyScore: q?.classification.score,
        complexity: q?.complexity,
        duration: p.finish && p.start ? (Date.parse(p.finish) - Date.parse(p.start)) / 864e5 : null,
        satisfaction: p.satisfaction || null,
      }
    }),
  )
  const decisions = proposals.filter((r) => ['Accepted', 'Declined'].includes(r.status))
  const cycles = leads.map(
    (l) =>
      (new Date(l.history.find((s: any) => s.stage === 'Won')?.at || l.updatedAt).getTime() -
        l.createdAt.getTime()) /
      864e5,
  )
  const invoices = await records.Invoices.find({
    ...dates,
    archived: false,
    $or: [{ shared: true }, { key: { $exists: false } }],
  })
  const balances = await Promise.all(invoices.map((x) => paymentStatus(x)))
  res.json({
    projects,
    tasks: [
      ...invoices.flatMap((invoice, i) =>
        balances[i].balance > 0
          ? [
              {
                tab: 'Invoices',
                name: invoice.name,
                org: invoice.org,
                id: invoice.id,
                date: invoice.fields.due,
                balance: balances[i].balance,
              },
            ]
          : [],
      ),
      ...all['Support Tickets']
        .filter((r) => r.status !== 'Resolved')
        .map((r) => ({
          tab: 'Support Tickets',
          name: r.name,
          org: r.org,
          id: r.id,
          status: r.status,
        })),
      ...all.Milestones.filter((r) => r.status !== 'Complete' && r.due).map((r) => ({
        tab: 'Milestones',
        name: r.name,
        org: r.org,
        id: r.id,
        date: r.due,
      })),
      ...(res.locals.user.role === 'admin'
        ? proposals
            .filter((p) => ['Draft', 'Internal review', 'Approved'].includes(p.status))
            .map((p) => ({ tab: 'Proposals', name: p.number, org: p.org, status: p.status }))
        : []),
    ],
    stats: {
      'Unallocated engineering hours': capacity ? capacity - sum(maintenance, 'included') : null,
      'Upcoming meetings': all.Projects.filter((p) => p.meeting && new Date(p.meeting) > new Date())
        .length,
      'Active opportunities': all.Opportunities.filter((r) => r.stage === 'Open').length,
      'Proposals outstanding': proposals.filter(
        (p) => ['Sent', 'Viewed'].includes(p.status) && p.expires > new Date(),
      ).length,
      'Proposal acceptance %': percent(
        decisions.filter((p) => p.status === 'Accepted').length,
        decisions.length,
      ),
      'Active projects': all.Projects.filter((p) => p.status === 'Active').length,
      'Contracted revenue ($)': sum(
        all.Contracts.filter((r) => r.status === 'Active'),
        'value',
      ),
      'Collected revenue ($)': sum(all.Payments, 'amount'),
      'Refunds ($)': sum(all.Payments, 'refund'),
      'Payment reversals ($)': sum(all.Payments, 'reversed'),
      'Stripe fees ($)': sum(all.Payments, 'fee'),
      'Critical incidents': all['Support Tickets'].filter(
        (x) => x.priority === 1 && x.status !== 'Resolved',
      ).length,
      'Awaiting response': all['Support Tickets'].filter((x) => x.unreadAdmin).length,
      'New inquiries': await Lead.countDocuments({ stage: 'New' }),
      'Monthly recurring revenue ($)': mrr,
      'Annual recurring revenue ($)': new D(mrr).mul(12).toNumber(),
      'Estimated gross profit ($)': projects.some((p) => p.estimatedProfit != null)
        ? sum(projects, 'estimatedProfit')
        : null,
      'Actual gross profit ($)': projects.some((p) => p.cost != null)
        ? sum(projects, 'actualProfit')
        : null,
      'Average project value ($)': projects.length
        ? new D(sum(projects, 'selling')).div(projects.length).toDecimalPlaces(2).toNumber()
        : null,
      'Average sales cycle (days)': cycles.length
        ? Number((cycles.reduce((s, n) => s + n, 0) / cycles.length).toFixed(1))
        : null,
      'Maintenance utilization %': percent(sum(maintenance, 'used'), sum(maintenance, 'included')),
      'Monthly infrastructure ($)': sum(hosting, 'infrastructure'),
      'Outstanding invoices ($)': sum(
        balances.filter((r) => r.balance > 0),
        'balance',
      ),
    },
  })
}
