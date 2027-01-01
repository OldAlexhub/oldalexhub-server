import { DateTime } from 'luxon'
import { records } from '../models/operations'
import { Attachment } from '../models/portal'
import { audit, Notification } from '../models/index'
import { zone, locked, today, add, settings } from './business'
import { notify, mail, office, dispatch } from './mail'
import { agreements, invoices, settlement, issue, sendBill } from './billing'
import { authorizedChange, tickets } from './delivery'
import { configuration, checkout, reconcile } from './stripe'
import { document } from './pdf'
import { usd } from '../shared/comparison'
import { Decimal as D } from 'decimal.js'
import { money } from './pricingEngine'

export async function reportMonth(row: any, period: string) {
  const f = row.fields,
    org = row.org,
    project = f.project
  const related = { org, archived: false, 'fields.project': project }
  const time = await records['Time Entries'].find({
    ...related,
    'fields.date': { $gte: period + '-01', $lt: add(period + '-01', 0, 1) },
  })
  const requests = await tickets.find({
    ...related,
    shared: true,
    createdAt: { $gte: new Date(period + '-01'), $lt: new Date(add(period + '-01', 0, 1)) },
  })
  const hours = money(time.reduce((s, r) => s.add(r.fields.hours), new D(0)))
  const p = await records.Projects.findById(project)
  const log = p?.fields.reports?.[period] || {}
  const lines: [string, string][] = [
    [row.name, period],
    ['Availability', log.availability == null ? 'No verified measurement' : log.availability + '%'],
    [
      'Recorded service hours',
      hours + ' consumed · ' + Math.max(0, money(D.sub(f.included, hours))) + ' remaining',
    ],
    [
      'Maintenance',
      time
        .filter((x) => x.shared)
        .map((x) => x.name)
        .join(', ') || 'No shared entries',
    ],
    [
      'Incidents and response',
      requests
        .map(
          (r) =>
            r.name +
            ' · P' +
            r.fields.priority +
            ' · ' +
            r.fields.status +
            ' · first response ' +
            (r.fields.responded
              ? Math.ceil((+new Date(r.fields.responded) - +r.createdAt) / 60000) + ' minutes'
              : 'unrecorded') +
            ' · resolved ' +
            (r.fields.resolved || 'unrecorded'),
        )
        .join('\n') || 'No recorded incidents',
    ],
    [
      'Outstanding requests',
      String(await tickets.countDocuments({ ...related, 'fields.status': { $ne: 'Resolved' } })),
    ],
    ['Recommendations', log.recommendations || 'Pending review'],
    ['Verified improvements', log.improvements || 'No verified improvements recorded'],
  ]
  const pdf = await document('Monthly service report', lines)
  const name = 'Service report ' + period + ' ' + row.id
  await Attachment.updateOne(
    { org, name },
    { $setOnInsert: { kind: 'Report', shared: true, bytes: pdf, createdBy: 'scheduler' } },
    { upsert: true },
  )
  await notify(
    org,
    'Monthly service report',
    row.name + ' · ' + period,
    'report:' + row.id + period,
    { attachment: pdf },
  )
}
export async function cycle(row: any, date: string) {
  await locked('billing:' + row.id, async () => {
    const a = await agreements.findOne({ _id: row.id, 'fields.status': 'Active', archived: false })
    if (!a?.fields.anchor) return
    const f = a.fields,
      auto = a.billing?.enabled && configuration().autopay
    const key = 'recurring:' + row.id + ':' + f.period
    if (auto && date >= add(f.period, -3) && date < f.period) {
      const sent = await notify(
        a.org,
        'Upcoming automatic payment',
        usd(f.monthly) +
          ' for ' +
          a.name +
          ' on ' +
          f.period +
          '. Manage payment preferences in Invoices.',
        key + ':advance',
      )
      if (sent === 'Accepted' || (process.env.NODE_ENV !== 'production' && sent === 'Local'))
        await agreements.updateOne(
          { _id: a.id, 'billing.setup': a.billing.setup },
          { $set: { 'billing.notice': f.period } },
        )
    }
    if (date < f.period) return
    const inv = await issue(
      {
        type: f.managed ? 'Managed hosting' : 'Recurring maintenance',
        org: a.org,
        agreement: a.id,
        project: f.project,
        items: [{ name: a.name + ' · ' + f.period, rate: f.monthly, qty: 1 }],
        due: add(f.period, f.terms || 0),
      },
      key,
      'scheduler',
    )
    if (auto && a.billing.notice === f.period && date === f.period)
      await locked('autopay:' + a.id, () => checkout(inv.id, a.org, 'scheduler', true))
    await agreements.updateOne(
      { _id: a.id, 'fields.period': f.period },
      {
        $set: {
          'fields.cycle': f.cycle + 1,
          'fields.period': add(f.anchor, 0, f.cycle + 1),
          'fields.used': 0,
        },
      },
    )
  })
}
export async function tick(now = new Date()) {
  const date = today(now),
    config = await settings()
  async function run(key: string, task: () => Promise<unknown>) {
    try {
      await task()
    } catch {
      await audit('scheduler', 'Job needs review', key)
    }
  }
  for (const row of await agreements.find({
    'fields.status': 'Active',
    'fields.anchor': { $exists: true },
    archived: false,
  })) {
    await run('billing:' + row.id, () => cycle(row, date))
    const period = add(date.slice(0, 7) + '-01', 0, -1).slice(0, 7)
    if (row.fields.anchor.slice(0, 7) <= period)
      await run(row.id, () =>
        locked('report:' + row.id + period, () => reportMonth(row, period), true),
      )
  }
  for (const inv of await invoices.find({
    shared: true,
    archived: false,
    'fields.cancelled': { $ne: true },
  })) {
    await run(inv.id, async () => {
      if (inv.billing?.intent && configuration().enabled) await reconcile(inv)
      if (
        inv.fields.due &&
        (await settlement(inv)).balance &&
        config.reminders.some((n) => add(inv.fields.due, n) === date)
      )
        await sendBill(inv, 'Payment reminder', 'reminder:' + date)
    })
  }
  for (const r of await tickets.find({
    archived: false,
    $or: [{ 'fields.status': { $ne: 'Resolved' } }, { 'fields.change.state': 'Approved' }],
  })) {
    const f = r.fields
    if (f.change?.state === 'Approved')
      await run(r.id, () => locked('approved:' + r.id, () => authorizedChange(r), true))
    if (
      f.status !== 'Resolved' &&
      ((!f.responded && new Date(f.escalateAt) <= now) ||
        (!f.workaround && !f.restored && new Date(f.resolveDue) <= now))
    ) {
      const key = 'escalate:' + r.id + ':' + (f.responded ? 'resolution' : 'response')
      await run(key, async () => {
        await mail(office, 'SLA escalation | P' + f.priority, r.name + ' · ' + r.id, undefined, {
          key,
        })
        await tickets.updateOne({ _id: r.id }, { $set: { 'fields.alert': true } })
      })
    }
  }
  const nowLocal = DateTime.fromJSDate(now, { zone: zone() })
  if (nowLocal.hour >= 9)
    for (const p of await records.Projects.find({
      shared: true,
      archived: false,
      'fields.status': 'Active',
      'fields.start': { $lte: date },
      'fields.steps': { $exists: true },
    })) {
      const f = p.fields
      const days = nowLocal
        .startOf('day')
        .diff(DateTime.fromISO(f.start, { zone: zone() }), 'days').days
      if (days <= 0) continue
      if (days % 7 === 0)
        await run(p.id, async () => {
          const key = 'weekly:' + p.id + ':' + date
          const latest = f.updates?.at(-1)
          if (!latest || latest.date < add(date, -6)) {
            const next = await records.Milestones.findOne({
              org: p.org,
              shared: true,
              archived: false,
              'fields.project': p.id,
              'fields.status': { $ne: 'Complete' },
            }).sort({ 'fields.due': 1 })
            await notify(
              p.org,
              'Weekly project update',
              p.name +
                ' · Last reported progress ' +
                f.progress +
                '%.' +
                (next ? ' Next milestone · ' + next.name + ' · ' + next.fields.due : '') +
                (f.delay ? ' Dependencies · ' + f.delay : '') +
                ' Review open items and send questions in your portal.',
              key,
            )
          }
          if (!f.meeting || new Date(f.meeting) <= now)
            await mail(
              office,
              'Schedule weekly meeting',
              p.name + ' · Confirm the next meeting with the customer.',
              undefined,
              { key: key + ':meeting' },
            )
        })
      if (
        date ===
        add(
          f.start,
          0,
          (nowLocal.year - Number(f.start.slice(0, 4))) * 12 +
            nowLocal.month -
            Number(f.start.slice(5, 7)),
        )
      )
        await run(p.id, () =>
          mail(
            office,
            'Monthly strategic review',
            p.name + ' · Review priorities, outcomes and open requests.',
            undefined,
            { key: 'strategy:' + p.id + ':' + date },
          ),
        )
    }
  for (const p of await records.Projects.find({
    archived: false,
    'fields.refinement': date,
    shared: true,
  }))
    await notify(
      p.org,
      'Refinement completion',
      p.name + ' · Scheduled refinement period ends today. Confirm outstanding actions.',
      'refinement:' + p.id,
    )
  for (const n of await Notification.find({
    $or: [
      { status: 'Sending', lockedUntil: { $lt: now } },
      { status: 'Queued', createdAt: { $lt: new Date(+now - 60000) } },
    ],
    payload: { $exists: true },
  }).limit(20))
    await dispatch(n.id)
}
export function startJobs() {
  if (process.env.BILLING_JOBS_ENABLED !== 'true') return
  const work = () =>
    locked('scheduler', () => tick()).catch(() =>
      console.warn('Billing cycle skipped or failed. Review scheduler audit.'),
    )
  void work()
  setInterval(work, 60000).unref()
}
