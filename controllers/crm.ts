import type { RequestHandler } from 'express'
import { z } from 'zod'
import { intake, pipeline, revenueLower, ranges, roles } from '../shared/forms'
import { classify } from '../services/pricingEngine'
import { digest, fail, id } from '../middleware/security'
import {
  Role,
  Lead,
  Organization,
  Contact,
  Discovery,
  Activity,
  User,
  Session,
  Notification,
  Audit,
  audit,
  current,
} from '../models/index'
import { mail } from '../services/mail'
export const submitDiscovery: RequestHandler = async (req, res) => {
  const answers: any = intake.parse(req.body)
  const { company, email, name, phone, title, employees, users, locations, revenue } = answers
  const fingerprint = digest(
    JSON.stringify([email, company.toLowerCase(), answers.problem.toLowerCase()]),
  )
  if (!(await Lead.exists({ fingerprint }))) {
    const config = await current()
    const classification = classify(
      {
        employees: +employees,
        locations: +locations,
        users: +users || undefined,
        revenue: revenueLower[ranges.indexOf(revenue)],
      },
      config.policy,
      config.version,
    )
    const lead = await Lead.create({
      fingerprint,
      company,
      email,
      name,
      stage: 'New',
      value: 0,
      createdBy: 'intake',
      history: [{ stage: 'New', at: new Date() }],
    })
    try {
      const org = await Organization.create({ name: company, createdBy: 'intake' })
      lead.org = org.id
      await lead.save()
      await Contact.create({ org: org.id, email, name, title, phone, createdBy: 'intake' })
      await Discovery.create({
        org: org.id,
        lead: lead.id,
        answers,
        classification,
        createdBy: 'intake',
      })
      await audit('intake', 'Discovery submitted', lead.id)
    } catch (e) {
      await Lead.deleteOne({ _id: lead.id })
      throw e
    }
    await Promise.all([
      mail(
        email,
        'Old Alex Hub | Discovery received',
        'Thank you for sharing your operational challenge. We will review it and follow up using your preferred contact method.',
        lead.id,
      ),
      mail(
        process.env.INTERNAL_EMAIL || 'staff@oah.test',
        'New discovery submission',
        'Review lead ' + lead.id + ' in the admin workspace.',
        lead.id,
      ),
    ])
  }
  res.status(202).json({ ok: true })
}
export const overview: RequestHandler = async (req, res) => {
  const since = z.iso
    .date()
    .optional()
    .parse(req.query.since || undefined)
  const until = z.iso
    .date()
    .optional()
    .parse(req.query.until || undefined)
  const filter = {
    archived: { $ne: true },
    createdAt: {
      $gte: since ? new Date(since) : new Date(0),
      $lt: until ? new Date(Date.parse(until) + 86400000) : new Date(Date.now() + 1),
    },
  }
  const page = z.coerce.number().int().min(1).max(10000).default(1).parse(req.query.page)
  const [leads, organizations, contacts, users, metrics] = await Promise.all([
    Lead.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * 100)
      .limit(100)
      .select('-fingerprint'),
    Organization.find({ archived: { $ne: true } })
      .sort({ name: 1 })
      .limit(500),
    Contact.find().sort({ createdAt: -1 }).limit(500),
    User.find(res.locals.user.role === 'admin' ? {} : { role: { $ne: 'client' } }).select(
      'name role email org disabled',
    ),
    Lead.aggregate([
      { $match: filter },
      { $group: { _id: '$stage', total: { $sum: 1 }, value: { $sum: '$value' } } },
    ]),
  ])
  res.json({ leads, organizations, contacts, users, metrics })
}
export const createOrganization: RequestHandler = async (req, res) => {
  const org = await Organization.create({
    name: z.string().trim().min(1).max(160).parse(req.body.name),
    createdBy: res.locals.user.id,
  })
  await audit(res.locals.user.id, 'Organization created', org.id)
  res.json(org)
}
export const leadDetails: RequestHandler = async (req, res) => {
  const lead = id.parse(req.params.id)
  res.json({
    discovery: await Discovery.findOne({ lead }),
    activity: await Activity.find({ lead }).sort({ createdAt: -1 }),
    email: await Notification.find({ lead }).sort({ createdAt: -1 }),
  })
}
export const updateLead: RequestHandler = async (req, res) => {
  const data = z
    .object({
      stage: z.enum(pipeline),
      value: z.number().min(0).max(1e9).multipleOf(0.01),
      assigned: z.string().max(100),
      followUp: z.union([z.iso.date(), z.literal('')]),
      tags: z.string().max(300),
      note: z.string().trim().max(4000),
      kind: z.enum(['Note', 'Call', 'Meeting', 'Email']),
      archived: z.boolean().optional(),
    })
    .parse(req.body)
  const { note, kind, ...update } = data
  const lead = await Lead.findById(id.parse(req.params.id)).orFail()
  const by = res.locals.user.id
  if (lead.stage !== update.stage) lead.history.push({ stage: update.stage, at: new Date(), by })
  lead.set({ ...update, updatedBy: by })
  await lead.save()
  if (note) await Activity.create({ lead: lead.id, org: lead.org, body: note, kind, createdBy: by })
  await audit(by, 'Updated lead', lead.id, data.stage)
  res.json(lead)
}
export const createUser: RequestHandler = async (req, res) => {
  const data = z
    .object({
      email: z.email().toLowerCase(),
      name: z.string().min(1).max(100),
      role: z.enum(roles),
      org: id.optional(),
    })
    .parse(req.body)
  if (data.role === 'client' && (!data.org || !(await Organization.exists({ _id: data.org }))))
    fail(400, 'Select an organization')
  const user = await User.create({ ...data, createdBy: res.locals.user.id })
  await audit(res.locals.user.id, 'Provisioned ' + user.role, user.id)
  res.json({ ok: true })
}
export const revokeUser: RequestHandler = async (req, res) => {
  const user = id.parse(req.params.id)
  if (user === res.locals.user.id) fail(400, 'Cannot disable your own account')
  const disabled = z.boolean().parse(req.body.disabled)
  await User.findByIdAndUpdate(user, { disabled, $unset: { reset: 1, resetUntil: 1 } }).orFail()
  await Session.deleteMany({ user })
  await audit(res.locals.user.id, disabled ? 'Disabled access' : 'Enabled access', user)
  res.json({ ok: true })
}
export const listRoles: RequestHandler = async (_req, res) =>
  res.json(await Role.find().select('name permissions'))
export const listAudit: RequestHandler = async (req, res) =>
  res.json(await Audit.find().sort({ createdAt: -1 }).limit(200))
