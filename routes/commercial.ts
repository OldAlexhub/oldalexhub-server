import { Router } from 'express'
import { z } from 'zod'
import { allow, id, fail } from '../middleware/security'
import { audit, User, Notification } from '../models/index'
import { records, Control } from '../models/operations'
import { ownership } from '../services/pricingPolicy'
import { organizationPortal } from '../controllers/portal'
import { onboard, invite, thread, tickets } from '../services/delivery'
import { previewEmail, dispatch, templates, notify } from '../services/mail'
import {
  invoicePdf,
  invoices,
  payments,
  issue,
  mutateInvoice,
  confirmMilestone,
  agreements,
} from '../services/billing'
import { configuration, checkout, setup, refund, reconcile } from '../services/stripe'
import {
  settings,
  settingsSchema,
  add,
  today,
  cash,
  alternatives,
  locked,
} from '../services/business'
import { names } from '../services/features'
import { current } from '../models/index'
export const financial = Router()
financial.get('/benchmarks', async (_req, res) => {
  const s = await settings()
  res.json({
    benchmarks: s.benchmarks,
    targets: s.operationalReview
      ? { availability: s.availability, monitorMinutes: s.monitorMinutes, backupDays: s.backupDays }
      : null,
    sla: s.verified
      ? {
          zone: s.zone,
          open: s.open,
          close: s.close,
          response: s.response,
          resolution: s.resolution,
        }
      : null,
  })
})
financial.post('/alternatives', (req, res) => res.json(alternatives(req.body)))
const staff = allow('admin', 'staff'),
  admin = allow('admin'),
  client = allow('client')
export const commercial = Router()
commercial.get('/admin/preview/:org', admin, organizationPortal)
commercial.get('/admin/commercial', admin, async (_req, res) => {
  const active = await current()
  res.json({
    ownership,
    names,
    settings: await settings(),
    stripe: configuration(),
    jobs: process.env.BILLING_JOBS_ENABLED === 'true',
    templates: templates.map(previewEmail),
    version: active.version,
    release: !!active.policy.offer?.release,
    failed: await Notification.find({ status: 'Failed' }).sort({ createdAt: -1 }).limit(100),
  })
})
commercial.post('/admin/commercial', admin, async (req, res) => {
  const value = settingsSchema.parse(req.body)
  await Control.updateOne({ key: 'operations' }, { value }, { upsert: true })
  await audit(res.locals.user.id, 'Reviewed commercial settings', 'operations')
  res.json({ ok: true })
})
commercial.post('/admin/retry/:id', admin, async (req, res) => {
  const status = await dispatch(id.parse(req.params.id))
  if (status === 'Failed')
    fail(422, 'Retry failed. For private account links issue a new invitation.')
  res.json({ status })
})
commercial.post('/admin/onboard', admin, async (req, res) =>
  res.json(await onboard(req.body, res.locals.user.id)),
)
commercial.post('/admin/invite/:id', admin, async (req, res) =>
  res.json({
    status: await invite(await User.findById(id.parse(req.params.id)).orFail(), res.locals.user.id),
  }),
)
commercial.post('/admin/milestone/:id', admin, async (req, res) => {
  await confirmMilestone(id.parse(req.params.id), res.locals.user.id)
  res.json({ ok: true })
})
commercial.post('/admin/project/:id', admin, async (req, res) => {
  const p = await records.Projects.findOne({
    _id: id.parse(req.params.id),
    archived: false,
  }).orFail()
  const v = z
    .object({
      progress: cash.max(100),
      update: z.string().trim().max(2000),
      meeting: z.iso.datetime().optional(),
      delay: z.string().max(500),
      acceptance: z.iso.date().optional(),
      repository: z.url().startsWith('https://').optional(),
      period: z
        .string()
        .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
        .optional(),
      availability: cash.max(100).optional(),
      recommendations: z.string().max(1500).optional(),
      improvements: z.string().max(1500).optional(),
    })
    .parse(req.body)
  if (v.acceptance && v.acceptance > today()) fail(422, 'Record actual acceptance only.')
  const f = p.fields
  if (v.period)
    f.reports = {
      ...f.reports,
      [v.period]: {
        availability: v.availability,
        recommendations: v.recommendations,
        improvements: v.improvements,
      },
    }
  if (v.acceptance && v.acceptance !== f.acceptance) {
    f.acceptance = v.acceptance
    f.warranty = add(v.acceptance, f.warrantyDays ?? 90)
    f.status = 'Completed'
  }
  if (v.update) f.updates = [...(f.updates || []), { date: today(), text: v.update }]
  Object.assign(f, {
    progress: v.progress,
    delay: v.delay,
    meeting: v.meeting ?? f.meeting,
    repository: v.repository,
  })
  p.markModified('fields')
  p.revision++
  await p.save()
  if (p.shared && v.update)
    await notify(
      p.org,
      'Weekly project update',
      p.name + ' · ' + v.update,
      'project:' + p.id + ':' + p.revision,
    )
  if (p.shared && v.acceptance)
    await notify(
      p.org,
      'Project delivery',
      p.name + ' · Accepted ' + v.acceptance + ' · Warranty through ' + f.warranty,
      'delivery:' + p.id + ':' + v.acceptance,
    )
  await audit(res.locals.user.id, 'Project update', p.id)
  res.json({ ok: true })
})
commercial.post('/admin/agreement/:id', admin, async (req, res) => {
  const status = z.enum(['Active', 'Paused', 'Closed']).parse(req.body.status)
  const agreement = id.parse(req.params.id)
  await locked('billing:' + agreement, () =>
    locked('autopay:' + agreement, async () => {
      await agreements
        .findOneAndUpdate(
          { _id: id.parse(req.params.id) },
          {
            $set: { 'fields.status': status },
            ...(status !== 'Active' ? { $unset: { billing: 1 } } : {}),
          },
        )
        .orFail()
    }),
  )
  await audit(res.locals.user.id, 'Agreement ' + status, String(req.params.id))
  res.json({ ok: true })
})
commercial.post('/admin/thread/:id', staff, async (req, res) => {
  await thread(id.parse(req.params.id), req.body, res.locals.user)
  res.json({ ok: true })
})
commercial.post('/portal/thread/:id', client, async (req, res) => {
  await thread(id.parse(req.params.id), req.body, res.locals.user)
  res.json({ ok: true })
})
commercial.get('/admin/inbox', staff, async (_req, res) =>
  res.json(
    await tickets.find({ archived: false, shared: true }).sort({ updatedAt: -1 }).limit(200),
  ),
)
commercial.post('/admin/issue', admin, async (req, res) => {
  const key = 'custom:' + z.uuid().parse(req.body.key)
  if (req.body.credit) fail(422, 'Apply verified research through the accepted proposal.')
  const r = await locked(key, () =>
    issue({ ...req.body, agreement: undefined }, key, res.locals.user.id),
  )
  res.json({ id: r.id })
})
commercial.post('/admin/invoice/:id', admin, async (req, res) =>
  res.json(await mutateInvoice(id.parse(req.params.id), req.body, res.locals.user.id)),
)
commercial.post('/admin/refund/:id', admin, async (req, res) => {
  await refund(id.parse(req.params.id), cash.positive().parse(req.body.amount), res.locals.user.id)
  res.json({ ok: true })
})
commercial.post('/admin/reconcile/:id', admin, async (req, res) => {
  await reconcile(await invoices.findById(id.parse(req.params.id)).orFail())
  res.json({ ok: true })
})
commercial.get('/billing/:id/pdf', async (req, res) => {
  const u = res.locals.user
  const inv = await invoices
    .findOne({
      _id: id.parse(req.params.id),
      archived: false,
      ...(u.role === 'client' ? { org: u.org, shared: true } : {}),
    })
    .orFail()
  const pay = req.query.payment
    ? await payments
        .findOne({
          _id: id.parse(req.query.payment),
          org: inv.org,
          'fields.invoice': inv.id,
          archived: false,
          ...(u.role === 'client' ? { shared: true } : {}),
        })
        .orFail()
    : null
  res
    .attachment((pay ? 'Receipt-' : 'Invoice-') + (inv.number || inv.id) + '.pdf')
    .send(await invoicePdf(inv, pay))
})
commercial.post('/portal/checkout/:id', client, async (req, res) =>
  res.json(await checkout(id.parse(req.params.id), res.locals.user.org, res.locals.user.id)),
)
commercial.post('/portal/autopay/:id', client, async (req, res) =>
  res.json(
    await setup(id.parse(req.params.id), res.locals.user, z.boolean().parse(req.body.consent)),
  ),
)
