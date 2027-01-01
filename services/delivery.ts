import { z } from 'zod'
import { Organization, Contact, User, audit, current } from '../models/index'
import { records } from '../models/operations'
import { Attachment } from '../models/portal'
import { Proposal, Research, Scenario } from '../models/pricing'
import { id, origin, digest, token, fail } from '../middleware/security'
import { mail, notify, office } from './mail'
import { cash, record, timeline, sla, settings, locked } from './business'
import { agreements, issue } from './billing'
import { allocate, money } from './pricingEngine'
import { milestones } from '../shared/proposal'
import { build } from './release'
import { example } from './features'
import { ownership, prepare } from './pricingPolicy'
import { Decimal as D } from 'decimal.js'
import { usd } from '../shared/comparison'
const text = z.string().trim().min(1).max(200)
export async function invite(user: any, actor: string) {
  if (user.role !== 'client' || user.disabled || user.password)
    fail(422, 'Only pending client accounts can be invited.')
  const key = token()
  await User.findOneAndUpdate(
    { _id: user.id, password: { $exists: false }, disabled: { $ne: true } },
    { reset: digest(key), resetUntil: new Date(Date.now() + 86400000) },
  ).orFail()
  await audit(actor, 'Portal invitation', user.id)
  return mail(
    user.email,
    'Welcome to Old Alex Hub | Activate Your Client Portal',
    'Hi ' +
      user.name.split(' ')[0] +
      ",\n\nWelcome to Old Alex Hub!\n\nWe're excited to begin working with you. Your dedicated client portal is ready. Use it to monitor project progress, communicate with us, review invoices, make payments and access project documents.\n\nAccount Email: " +
      user.email +
      '\n\nUse the secure button below within 24 hours to create your password and access your account. If you have any questions, simply reply to this email.\n\nWelcome aboard!\n\nMohamed Gad, MSDS\nFounder\nOld Alex Hub, LLC\ninfo@oldalexhub.com',
    undefined,
    { action: { label: 'Activate My Account', url: origin + '/portal#reset=' + key } },
  )
}
export async function onboard(raw: unknown, actor: string) {
  const v = z
    .object({
      org: id.optional(),
      company: text,
      name: text,
      email: z.email().toLowerCase(),
      phone: z.string().max(45),
      project: text,
      plan: z.int().min(0).max(2),
      tier: z.int().min(0).max(5),
      price: cash.positive(),
      discount: cash,
      proposal: id.optional(),
      monthly: cash,
      included: cash,
      start: z.iso.date(),
      billing: z.iso.date().optional(),
      terms: z.int().min(0).max(365),
      approved: z.literal(true),
      contract: z.boolean(),
    })
    .parse(raw)
  if (v.proposal && !v.org) fail(422, 'Choose the organization for this proposal.')
  const accepted = v.proposal
    ? await Proposal.findOne({ _id: v.proposal, org: v.org, status: 'Accepted' }).orFail()
    : null
  const scenario = accepted ? await Scenario.findById(accepted.scenario).orFail() : null
  const { policy: p, version } = scenario ?? (await current())
  const cap = p.offer?.release?.ceilings[v.tier] ?? [2000, 3500, 5000, 7500, 10000, 12000][v.tier]
  if (
    (v.price > cap && !scenario) ||
    v.discount > v.price ||
    (!v.plan && (v.monthly || v.discount || v.included)) ||
    (v.plan && !v.monthly) ||
    (v.billing && v.billing < v.start)
  )
    fail(422, 'Review ceiling, plan charges and billing date.')
  const pct = v.contract && v.plan ? (p.offer?.release?.discounts ?? [10, 20])[v.plan - 1] : 0
  if (!scenario && v.discount > money(D.mul(v.price, pct).div(100)))
    fail(422, 'Discount exceeds agreement eligibility.')
  const extras = v.plan
    ? (p.offer?.services[v.plan - 1][v.tier].costs.map((n: number | null) => n ?? 0) ?? [])
    : []
  if (
    v.plan &&
    v.monthly <
      D.sum(new D(v.included).mul(p.plans[v.plan - 1].engineering), ...extras)
        .div(D.sub(1, p.recurringMargin))
        .toNumber()
  )
    fail(422, 'Monthly amount below protected service labor.')
  const research = accepted?.credit
    ? await Research.findOne({ _id: accepted.credit, org: v.org }).orFail()
    : null
  const selected = scenario?.snapshot.feature
  if (
    selected &&
    (selected.plan !== v.plan ||
      (v.plan &&
        (selected.contract !== v.contract ||
          v.monthly !== scenario.snapshot.recurring[v.plan - 1].monthly ||
          v.included !== scenario.policy.offer.services[v.plan - 1][v.tier].hours)))
  )
    fail(422, 'Match the accepted ownership, contract, monthly rate and included hours.')
  const credit = research ? scenario.snapshot.input.credit : 0
  if (
    scenario &&
    (scenario.snapshot.price !== v.price ||
      scenario.snapshot.input.discount !== v.discount ||
      scenario.snapshot.tier !== v.tier)
  )
    fail(422, 'Use the accepted proposal amounts and tier.')
  if (v.price < v.discount + credit) fail(422, 'Reductions exceed investment.')
  const schedule = allocate(
    v.price,
    credit,
    v.discount,
    scenario?.policy.milestones ?? p.milestones,
  )
  const dates = timeline(v.start)
  const key = accepted
    ? 'accepted:' + accepted.id
    : 'onboard:' + digest([v.email, v.project, v.start].join('|'))
  return locked(key, async () => {
    if (await records.Projects.exists({ key })) fail(409, 'Already onboarded.')
    const existing = await User.findOne({ email: v.email })
    if (
      existing &&
      (!v.org || existing.org !== v.org || existing.role !== 'client' || existing.disabled)
    )
      fail(422, 'Account unavailable for this organization.')
    const org = v.org
      ? await Organization.findById(v.org).orFail()
      : new Organization({ name: v.company, createdBy: actor })
    const created: any[] = []
    let user = existing
    try {
      if (!v.org) {
        await org.save()
        created.push(org)
      }
      if (!(await Contact.exists({ org: org.id, email: v.email })))
        created.push(
          await Contact.create({
            org: org.id,
            name: v.name,
            email: v.email,
            phone: v.phone,
            createdBy: actor,
          }),
        )
      if (!user) {
        user = await User.create({
          name: v.name,
          email: v.email,
          role: 'client',
          org: org.id,
          createdBy: actor,
        })
        created.push(user)
      }
      const project = await record(
        'Projects',
        org.id,
        v.project,
        {
          ...dates,
          billing: v.billing || dates.billing,
          terms: v.terms,
          status: 'Active',
          progress: 0,
          price: money(new D(v.price).sub(v.discount).sub(credit)),
          tier: v.tier,
          plan: v.plan,
          ownership: ownership[v.plan],
          discount: v.discount,
          credit,
          research: research?.paid ?? 0,
          schedule,
          scenario: scenario?.id,
          version,
          warrantyDays: p.warrantyDays,
          updates: [],
        },
        actor,
        key,
      )
      created.push(project)
      for (const [index, item] of schedule.entries())
        created.push(
          await record(
            'Milestones',
            org.id,
            milestones[index],
            {
              amount: item.due,
              installment: item,
              project: project.id,
              status: 'Pending',
              due: [v.start, dates.steps[0].due, dates.steps[2].due, dates.finish][index],
            },
            actor,
            key + ':' + index,
          ),
        )
      if (v.plan)
        created.push(
          await record(
            'Maintenance Agreements',
            org.id,
            v.project,
            {
              project: project.id,
              monthly: v.monthly,
              included: v.included,
              used: 0,
              status: 'Active',
              period: v.billing || dates.billing,
              anchor: v.billing || dates.billing,
              cycle: 0,
              terms: v.terms,
              contract: v.contract,
              ownership: ownership[v.plan],
              managed: v.plan === 2,
            },
            actor,
            key + ':agreement',
          ),
        )
    } catch (e) {
      for (const row of created.reverse()) await row.deleteOne()
      throw e
    }
    await audit(actor, 'Created client and approved start', org.id, key)
    if (!user.password) await invite(user, actor)
    await notify(
      org.id,
      'Project commencement',
      v.project + ' · Agreed start ' + v.start + ' · Target release ' + dates.finish,
      key + ':start',
    )
    return { org: org.id, user: user.id, dates }
  })
}
export const tickets = records['Support Tickets']
export async function newTicket(raw: unknown, u: any) {
  const v = z
    .object({
      name: text,
      description: z.string().trim().min(1).max(4000),
      type: z.enum(['Support', 'Enhancement', 'Data export', 'Bug', 'Message']),
      project: id.optional(),
      priority: z.int().min(1).max(4).default(3),
    })
    .parse(raw)
  if (v.project)
    await records.Projects.findOne({
      _id: v.project,
      org: u.org,
      shared: true,
      archived: false,
    }).orFail()
  const config = await settings()
  const t = await record(
    'Support Tickets',
    u.org,
    v.name,
    {
      type: v.type,
      project: v.project,
      priority: v.priority,
      status: 'Open',
      unreadAdmin: true,
      messages: [],
      acknowledged: new Date(),
      ...(await sla(new Date(), v.priority, config)),
    },
    u.id,
    undefined,
    v.description,
  )
  await audit(u.id, 'Submitted ' + v.type, t.id)
  await Promise.all([
    mail(office, 'P' + v.priority + ' | ' + v.name, v.description, undefined, {
      key: 'ticket:' + t.id,
    }),
    mail(
      u.email,
      'Support acknowledgment | ' + v.name,
      'We received your request. This automated acknowledgment is separate from a human response. No work has been billed.',
      undefined,
      { key: 'ack:' + t.id },
    ),
  ])
  return { id: t.id }
}
export async function thread(tid: string, raw: unknown, u: any) {
  const admin = u.role !== 'client'
  const v = z
    .object({
      body: z.string().trim().max(4000).default(''),
      file: id.optional(),
      action: z.enum([
        'Reply',
        'Read',
        'Workaround',
        'Restored',
        'Resolved',
        'Assess',
        'Approve',
        'Decline',
      ]),
      features: z.array(z.int().min(0).max(27)).max(28).optional(),
      due: z.iso.date().optional(),
      classification: z
        .enum([
          'Warranty defect',
          'Maintenance',
          'Minor adjustment',
          'New functionality',
          'Major enhancement',
          'Additional product',
        ])
        .optional(),
      revision: z.int().optional(),
    })
    .parse(raw)
  const row = await tickets
    .findOne({ _id: tid, shared: true, archived: false, ...(admin ? {} : { org: u.org }) })
    .orFail()
  const f = { ...row.fields },
    now = new Date()
  if (v.file) await Attachment.findOne({ _id: v.file, org: row.org, shared: true }).orFail()
  if (v.action === 'Read') {
    await tickets.updateOne(
      { _id: tid, revision: row.revision },
      { $set: { ['fields.' + (admin ? 'unreadAdmin' : 'unreadClient')]: false } },
    )
    return
  }
  if (
    (!admin && !['Reply', 'Approve', 'Decline'].includes(v.action)) ||
    (admin && ['Approve', 'Decline'].includes(v.action))
  )
    fail(403, 'Unavailable action')
  if (v.action === 'Reply' && !v.body) fail(400, 'Enter a message.')
  if (admin) {
    f.owner = u.name
    f.responded ??= now
    f.status = v.action === 'Resolved' ? 'Resolved' : 'In progress'
    if (['Restored', 'Resolved', 'Workaround'].includes(v.action)) f[v.action.toLowerCase()] = now
  }
  let body = v.body
  if (v.action === 'Assess') {
    if (!f.project || !v.due || !v.classification || f.change?.state === 'Approved')
      fail(422, 'Choose an open project request, classification and delivery date.')
    const project = await records.Projects.findOne({
      _id: f.project,
      org: row.org,
      archived: false,
    }).orFail()
    const active = await current(),
      p = prepare(active.policy)
    let price = 0,
      items: string[] = []
    if (
      ['New functionality', 'Major enhancement', 'Additional product'].includes(v.classification)
    ) {
      if (!p.offer.release || !v.features?.length)
        fail(422, 'Activate reviewed feature pricing and select features first.')
      const service = await agreements.exists({
        org: row.org,
        'fields.project': project.id,
        'fields.status': 'Active',
        archived: false,
      })
      const tier = project.fields.tier ?? 1
      const result = build(
        p,
        tier,
        p.size[tier],
        { ...example, products: [], functions: [] },
        1,
        !!service,
        v.features,
      )
      const b = result.public
      if (b.deferred.length || !b.eligible[0] || !b.gross)
        fail(422, 'Scope or profitability requires review.')
      price = money(D.sub(b.gross, b.discounts[0]))
      items = b.items.map((x) => x.name)
    }
    f.change = {
      price,
      items,
      due: v.due,
      state: 'Offered',
      classification: v.classification,
      version: active.version,
    }
    body += ' · ' + v.classification + ' · ' + usd(price) + ' · ' + v.due + ' ' + items.join(', ')
  }
  if (['Approve', 'Decline'].includes(v.action)) {
    if (f.change?.state !== 'Offered' || row.revision !== v.revision)
      fail(422, 'Refresh this offer.')
    f.change = {
      ...f.change,
      state: v.action === 'Approve' ? 'Approved' : 'Declined',
      by: u.id,
      at: now,
    }
  }
  f.messages = [
    ...(f.messages || []),
    { from: u.name, at: now, body, file: v.file, action: v.action },
  ]
  f.unreadAdmin = !admin
  f.unreadClient = admin
  await tickets
    .findOneAndUpdate(
      { _id: tid, revision: row.revision },
      { $set: { fields: f }, $inc: { revision: 1 } },
    )
    .orFail()
  await audit(u.id, 'Ticket ' + v.action, tid)
  if (v.action === 'Approve') await authorizedChange({ ...row.toObject(), id: tid, fields: f })
  if (admin)
    await notify(
      row.org,
      (v.action === 'Resolved' ? 'Support resolution' : 'New message') + ' | ' + row.name,
      body || v.action,
      'thread:' + tid + ':' + row.revision,
    )
  else await mail(office, 'New message | ' + row.name, body || v.action)
}
export async function authorizedChange(row: any) {
  const f = row.fields,
    c = f.change
  if (c?.state !== 'Approved') return
  const key = 'change:' + row.id
  if (!(await records.Deliverables.exists({ key })))
    await record(
      'Deliverables',
      row.org,
      row.name,
      { project: f.project, status: 'Approved', due: c.due, amount: c.price },
      c.by,
      key,
    )
  if (c.price)
    await issue(
      {
        org: row.org,
        project: f.project,
        due: c.due,
        type: 'Additional development',
        items: [{ name: row.name, qty: 1, rate: c.price }],
      },
      key,
      c.by,
    )
}
