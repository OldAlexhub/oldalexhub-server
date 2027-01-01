import { inquiryPricing } from '../routes/publicPricing'
import type { RequestHandler } from 'express'
import { z } from 'zod'
import { inquiry, intake, pipeline, revenueLower, ranges, roles } from '../shared/forms'
import { classify } from '../services/pricingEngine'
import { digest, fail, id, token } from '../middleware/security'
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
import { origin, fail as reject } from '../middleware/security'
import { usd } from '../shared/comparison'
import { mail, office } from '../services/mail'
import { mailSettings } from '../services/resend'
export const submitInquiry: RequestHandler = async (req, res) => {
  if (req.body.eligibility !== 'None of the above')
    reject(
      422,
      'We cannot accept this project without confirming eligibility under our Business Ethics policy.',
    )
  const estimate = await inquiryPricing(req)
  const pricing = estimate?.snapshot
  const answers = { ...inquiry.parse(req.body), ...(pricing ? { pricing } : {}) }
  const { name, email, company, problem, phone } = answers
  const fingerprint = digest(
    JSON.stringify([
      'inquiry',
      email,
      company.toLowerCase(),
      problem.toLowerCase(),
      ...(pricing ? [pricing.reference] : []),
    ]),
  )
  const prior = await Lead.findOne({ fingerprint })
  if (prior) return res.status(202).json({ ok: true, reference: prior.inquiry?.reference })
  const createdBy = 'inquiry'
  const lead = new Lead({
    fingerprint,
    name,
    email,
    company,
    stage: 'New',
    value: 0,
    createdBy,
    inquiry: answers,
    history: [{ stage: 'New', at: new Date() }],
  })
  const reference = 'OAH-' + lead.id.slice(-12).toUpperCase()
  lead.inquiry = {
    ...answers,
    reference,
    review:
      /wine|beer|casino|betting|adult entertainment|alcohol|gaming|nightclub|liquor|wager/i.test(
        answers.industry + ' ' + problem,
      )
        ? 'Eligibility review needed'
        : 'Declared eligible',
  }
  const org = new Organization({ name: company, createdBy })
  const contact = new Contact({ org: org.id, name, email, phone, createdBy })
  lead.org = org.id
  try {
    await lead.save()
    await org.save()
    await contact.save()
    await audit(createdBy, 'Consultation requested', lead.id)
  } catch (error) {
    await Promise.all([
      Lead.deleteOne({ _id: lead.id }),
      Organization.deleteOne({ _id: org.id }),
      Contact.deleteOne({ _id: contact.id }),
    ])
    if ((error as { code?: number }).code === 11000 && (await Lead.exists({ fingerprint })))
      return res.status(202).json({ ok: true })
    throw error
  }
  const stamp = new Date().toISOString()
  const details = [
    name,
    company,
    email,
    phone,
    answers.industry,
    answers.employees + ' employees',
    problem,
  ]
    .filter(Boolean)
    .join('\n')
  const choice = pricing?.options[pricing.selection.plan]
  const summary =
    pricing && choice
      ? [
          pricing.reference +
            ' · Policy ' +
            pricing.version +
            (pricing.preview ? ' · Local preview' : ''),
          pricing.classification,
          pricing.solution,
          'Company measures ' + JSON.stringify(pricing.selection.company || {}),
          ...Object.entries(pricing.release?.answers ?? {})
            .filter(([, v]) => v != null)
            .map(([k, v]) => k + ' · ' + v),
          ...(pricing.release?.items ?? []).map(
            (v) =>
              v.name +
              ' × ' +
              v.count +
              ' ' +
              usd(v.amount) +
              (v.required ? ' shared dependency' : ''),
          ),
          'Recommended ' + pricing.options[pricing.release?.recommendation ?? 0].name,
          'Selected ' + choice.name,
          'Development ' +
            (pricing.gross == null ? 'To assess' : usd(pricing.gross)) +
            ' · Research ' +
            usd(pricing.research) +
            ' · Credit ' +
            usd(pricing.applied) +
            ' · Discount ' +
            usd(pricing.discount),
          'OAH monthly ' + usd(choice.oah) + ' · Annual subtotal ' + usd(choice.annualTotal),
          ...choice.comparison
            .filter((v) => [1, 3, 5, 10].includes(v.year))
            .map((v) => 'Year ' + v.year + ' · ' + usd(v.cost)),
          'Unresolved ' + choice.unknown.join(', '),
          'Qualifying scope only. 30 days to initial release and 30 days of refinement following start conditions.',
        ].join('\n')
      : ''
  const attachment = estimate?.attachment
  await Promise.all([
    mail(
      email,
      "Old Alex Hub | We've Received Your Inquiry " + reference,
      'Hi ' +
        name.split(' ')[0] +
        ',\n\nThank you for reaching out to Old Alex Hub. Your inquiry has been successfully submitted to our team.\n\nReference Number: ' +
        reference +
        '\nSubmitted: ' +
        stamp +
        '\nContact: ' +
        office +
        '\n\nWe will review the information you provided and follow up regarding your requirements and the next steps. If you have any additional information, simply reply to this email.\n\nThank you for considering Old Alex Hub.\nOld Alex Hub, LLC\nOrlando, Florida\n' +
        office +
        '\n\n' +
        details +
        '\n' +
        summary,
      lead.id,
      { attachment, key: lead.id + '-customer' },
    ),
    mail(
      office,
      'New Business Inquiry | ' + company + ' | ' + reference,
      stamp + ' · ' + reference + '\n' + details + '\n' + lead.inquiry.review + '\n' + summary,
      lead.id,
      {
        attachment,
        key: lead.id + '-office',
        action: { label: 'Open dashboard', url: origin + '/admin' },
      },
    ),
  ])
  res.status(202).json({ ok: true, reference })
}

const eligible = { stage: { $in: ['Qualified', 'Discovery Scheduled'] }, archived: { $ne: true } }
export const inviteDiscovery: RequestHandler = async (req, res) => {
  const key = token()
  const lead = id.parse(req.params.id)
  if (await Discovery.exists({ lead })) fail(409, 'Discovery already completed.')
  await Lead.findOneAndUpdate(
    { _id: lead, ...eligible },
    { discoveryKey: digest(key), discoveryExpiry: new Date(Date.now() + 7 * 86400000) },
  ).orFail()
  await audit(res.locals.user.id, 'Discovery invitation created', lead)
  res.json({ key })
}
export const submitDiscovery: RequestHandler = async (req, res) => {
  const answers: any = intake.parse(req.body)
  const { company, email, name, phone, title, employees, users, locations, revenue } = answers
  const fingerprint = digest(
    JSON.stringify([email, company.toLowerCase(), answers.problem.toLowerCase()]),
  )
  const invited = req.body.invitation !== undefined
  if (invited || !(await Lead.exists({ fingerprint }))) {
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
    if (invited) {
      const key = digest(
        z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .parse(req.body.invitation),
      )
      const existing = await Lead.findOne({
        ...eligible,
        discoveryKey: key,
        discoveryExpiry: { $gt: new Date() },
        email,
      })
      if (!existing) fail(400, 'Check your business email or request a new discovery link.')
      await Discovery.create({
        org: existing.org,
        lead: existing.id,
        answers,
        classification,
        createdBy: 'intake',
      })
      await Lead.updateOne(
        { _id: existing.id },
        { $unset: { discoveryKey: 1, discoveryExpiry: 1 }, $set: { hasDiscovery: true } },
      )
      await audit('intake', 'Discovery submitted', existing.id)
      await Promise.all([
        mail(
          email,
          'Old Alex Hub | Discovery received',
          'Thank you. Your discovery answers are now with our team.',
          existing.id,
        ),
        mail(
          process.env.INTERNAL_EMAIL || 'staff@oah.test',
          'Discovery received',
          'Review lead ' + existing.id + ' in the admin workspace.',
          existing.id,
        ),
      ])
      return res.status(202).json({ ok: true })
    }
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
  const stage = z
    .enum([...pipeline, 'Pipeline'])
    .optional()
    .parse(req.query.stage || undefined)
  const query = z.string().trim().max(160).default('').parse(req.query.q)
  const org = id.optional().parse(req.query.org || undefined)
  const search = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
  const filter = {
    ...(org ? { org } : {}),
    ...(stage ? { stage: stage === 'Pipeline' ? { $in: pipeline.slice(4, 11) } : stage } : {}),
    ...(query
      ? { $or: ['company', 'name', 'email', 'tags'].map((key) => ({ [key]: search })) }
      : {}),
    ...(req.query.discovery === '1'
      ? { $and: [{ $or: [{ createdBy: 'intake' }, { hasDiscovery: true }] }] }
      : {}),
    archived: { $ne: true },
    createdAt: {
      $gte: since ? new Date(since) : new Date(0),
      $lt: until ? new Date(Date.parse(until) + 86400000) : new Date(Date.now() + 1),
    },
  }
  const page = z.coerce.number().int().min(1).max(10000).default(1).parse(req.query.page)
  const [leads, organizations, contacts, users, metrics, followUps] = await Promise.all([
    Lead.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * 100)
      .limit(100)
      .select('-fingerprint'),
    Organization.find({ archived: { $ne: true } })
      .sort({ name: 1 })
      .limit(500),
    Contact.find().sort({ createdAt: -1 }).limit(500),
    User.find(res.locals.user.role === 'admin' ? {} : { role: { $ne: 'client' } }).select(
      'name role email org disabled password',
    ),
    Lead.aggregate([
      { $match: filter },
      { $group: { _id: '$stage', total: { $sum: 1 }, value: { $sum: '$value' } } },
    ]),
    Lead.find({
      archived: { $ne: true },
      stage: { $nin: ['Lost', 'Won', 'Disqualified'] },
      followUp: { $gt: '' },
    })
      .select('company followUp stage name org')
      .sort({ followUp: 1 })
      .limit(10),
  ])
  res.json({
    leads,
    organizations,
    contacts,
    users: users.map((u) => ({
      _id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      org: u.org,
      disabled: u.disabled,
      activated: !!u.password,
    })),
    metrics,
    followUps,
    ...(res.locals.user.role === 'admin' ? { mailMode: mailSettings(process.env).mode } : {}),
  })
}
const contactFields = z.object({
  name: z.string().trim().min(1).max(160),
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  phone: z.string().trim().max(64).default(''),
  title: z.string().trim().max(160).default(''),
})
export const saveContact: RequestHandler = async (req, res) => {
  const fields = contactFields.parse(req.body)
  const org = id.parse(req.body.org)
  await Organization.findOne({ _id: org, archived: { $ne: true } }).orFail()
  const key = id.optional().parse(req.params.id)
  const by = res.locals.user.id
  if (await Contact.exists({ org, email: fields.email, ...(key ? { _id: { $ne: key } } : {}) }))
    fail(422, 'This organization already has a contact with that email.')
  const contact = key
    ? await Contact.findOneAndUpdate(
        { _id: key, org },
        { ...fields, updatedBy: by },
        { returnDocument: 'after' },
      ).orFail()
    : await Contact.create({ ...fields, org, createdBy: by })
  await audit(by, key ? 'Contact updated' : 'Contact added', contact.id, fields.name)
  res.json(contact)
}

// Manual leads are private CRM entries. Only the public intake sends discovery mail.
export const createLead: RequestHandler = async (req, res) => {
  const input = contactFields
    .extend({
      org: id.optional(),
      company: z.string().trim().min(1).max(160).optional(),
      followUp: z.union([z.iso.date(), z.literal('')]).default(''),
      value: z.number().min(0).max(1e9).multipleOf(0.01).default(0),
      stage: z.enum(pipeline).default('New'),
      note: z.string().trim().max(4000).default(''),
    })
    .parse(req.body)
  if (!input.org && !input.company) fail(400, 'Choose or name an organization')
  const by = res.locals.user.id
  const org = input.org
    ? await Organization.findOne({ _id: input.org, archived: { $ne: true } }).orFail()
    : await Organization.create({ name: input.company, createdBy: by })
  const { name, email, stage, value, followUp, note } = input
  const lead = new Lead({
    org: org.id,
    company: org.name,
    name,
    email,
    stage,
    value,
    followUp,
    fingerprint: token(),
    assigned: by,
    createdBy: by,
    history: [{ stage, at: new Date(), by }],
  })
  let addedContact
  try {
    const result = await Contact.updateOne(
      { org: org.id, email },
      { $setOnInsert: { ...contactFields.parse(input), org: org.id, createdBy: by } },
      { upsert: true },
    )
    addedContact = result.upsertedId
    await lead.save()
    if (note)
      await Activity.create({ lead: lead.id, org: org.id, body: note, kind: 'Note', createdBy: by })
    await audit(by, 'Lead added', lead.id, org.name)
  } catch (error) {
    await Activity.deleteMany({ lead: lead.id })
    await Lead.deleteOne({ _id: lead.id })
    if (addedContact) await Contact.deleteOne({ _id: addedContact })
    if (!input.org) await Organization.deleteOne({ _id: org.id })
    throw error
  }
  res.status(201).json({ id: lead.id, org: org.id })
}
export const createOrganization: RequestHandler = async (req, res) => {
  const org = await Organization.create({
    name: z.string().trim().min(1).max(160).parse(req.body.name),
    createdBy: res.locals.user.id,
  })
  await audit(res.locals.user.id, 'Organization created', org.id, org.name)
  res.json(org)
}
export const leadDetails: RequestHandler = async (req, res) => {
  const lead = id.parse(req.params.id)
  res.json({
    lead: await Lead.findById(lead).select('-fingerprint').orFail(),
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
