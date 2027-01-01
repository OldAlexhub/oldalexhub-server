import { build } from '../services/release'
import { Decimal as D } from 'decimal.js'
import { example, names, reserves, factors } from '../services/features'
import { commercialLabels, extraLabels } from '../services/offering'
import {
  upgrade,
  prepare,
  prices,
  readiness,
  annual,
  table,
  extras,
} from '../services/pricingPolicy'
import { calculate, creditCap, scheduleText } from '../services/publicPricing'
import type { RequestHandler } from 'express'
import { Scenario, Override, Research, Proposal, Version } from '../models/pricing'
import { z } from 'zod'
import { Config, Lead, Organization, Discovery, current, audit } from '../models/index'
import { digest, token, id, fail, origin } from '../middleware/security'
import {
  dimensions,
  money,
  policySchema,
  quote,
  estimateSchema,
  blank,
  complexity,
  disciplines,
  tiers,
  expenses,
  monthly,
} from '../services/pricingEngine'
import { sections, plans, milestones } from '../shared/proposal'
import { usd } from '../shared/comparison'
import { document } from '../services/pdf'
import { mail, notify, office } from '../services/mail'
const day = 864e5
const note = z.string().trim().min(1).max(4000)
const validOrg = async (value: unknown) => Organization.findById(id.parse(value)).orFail()
export const pricingWorkspace: RequestHandler = async (_req, res) => {
  await Proposal.updateMany(
    { status: { $in: ['Sent', 'Viewed', 'Approved'] }, expires: { $lte: new Date() } },
    { status: 'Expired' },
  )
  const active = await current()
  const versions = await Config.find().sort({ version: -1 }).limit(50)
  res.json({
    active,
    prepared: upgrade(active.policy),
    names,
    reserves,
    factors,
    commercialLabels,
    extraLabels,
    versions: versions.map((v) => ({
      ...v.toObject(),
      issues: v.state === 'Draft' ? readiness(v.policy) : [],
      editable: upgrade(v.policy),
    })),
    scenarios: await Scenario.find().sort({ createdAt: -1 }).limit(100),
    research: await Research.find().limit(200),
    proposals: await Proposal.find().select('-link').sort({ createdAt: -1 }).limit(100),
    blank,
    complexity,
    disciplines,
    tiers,
    expenses,
    monthly,
  })
}
export const previewPolicy: RequestHandler = async (req, res) => {
  const policy = policySchema.parse(req.body.policy)
  if (!policy.offer) fail(422, 'Prepare public pricing fields first.')
  const active = await current()
  const p = prepare(policy)
  const selection = req.body.selection ?? { tier: 1, solution: 0 }
  const proposed = calculate(
    p,
    active.version,
    p.offer.release
      ? {
          tier: selection.tier,
          design: selection.design ?? { ...example, products: [selection.solution ?? 1] },
        }
      : selection,
    true,
  )
  res.json({
    issues: readiness(p),
    active: prices(active.policy),
    rates: prices(p),
    proposed,
    previous:
      active.policy.offer &&
      !p.offer.release &&
      !active.policy.offer.release &&
      active.policy.offer.solutions[selection.solution]
        ? calculate(active.policy, active.version, selection)
        : null,
  })
}
export const createPolicy: RequestHandler = async (req, res) => {
  const policy = policySchema.parse(req.body.policy)
  const previous = await Config.findOne().sort({ version: -1 }).orFail()
  const draft = await Config.create({
    version: previous.version + 1,
    policy,
    state: 'Draft',
    createdBy: res.locals.user.id,
  })
  await audit(res.locals.user.id, 'Policy draft', draft.id)
  res.json(draft)
}
export const publishPolicy: RequestHandler = async (req, res) => {
  const effective = req.body.effective
    ? new Date(z.iso.datetime().parse(req.body.effective))
    : new Date()
  const candidate = await Config.findOne({ _id: id.parse(req.params.id), state: 'Draft' }).orFail()
  const issues = readiness(policySchema.parse(candidate.policy))
  if (issues.length) fail(422, 'Pricing not ready. ' + issues.slice(0, 3).join(' · '))
  const draft = await Config.findOneAndUpdate(
    { _id: id.parse(req.params.id), state: 'Draft' },
    { $set: { effective, state: 'Published', updatedBy: res.locals.user.id } },
    { returnDocument: 'after' },
  ).orFail()
  await audit(
    res.locals.user.id,
    'Policy approved and published',
    draft.id,
    effective.toISOString(),
  )
  res.json(draft)
}
export const getDiscovery: RequestHandler = async (req, res) =>
  res.json(await Discovery.findOne({ org: id.parse(req.params.org) }))
export const createResearch: RequestHandler = async (req, res) => {
  const org = await validOrg(req.body.org)
  const data = z
    .object({
      name: note,
      progress: note,
      paid: z.number().min(0).max(1e8).multipleOf(0.01),
      paidOn: z.iso.date(),
      shared: z.boolean(),
    })
    .parse(req.body)
  if (Date.parse(data.paidOn) > Date.now()) fail(400, 'Future payment date')
  const r = await Research.create({ ...data, org: org.id, createdBy: res.locals.user.id })
  await audit(res.locals.user.id, 'Research recorded', r.id)
  res.json(r)
}
export const updateResearch: RequestHandler = async (req, res) => {
  const update = z.object({ progress: note, shared: z.boolean() }).parse(req.body)
  const record = await Research.findByIdAndUpdate(
    id.parse(req.params.id),
    { ...update, updatedBy: res.locals.user.id },
    { returnDocument: 'after' },
  ).orFail()
  await audit(res.locals.user.id, 'Research updated', record.id)
  if (record.shared && record.progress === 'Complete')
    await notify(record.org, 'Research completion', record.name, 'research:' + record.id)
  res.json(record)
}
export const estimate: RequestHandler = async (req, res) => {
  const config = await current()
  if (req.body.version != null && req.body.version !== config.version)
    fail(422, 'Pricing has changed. Refresh the estimate.')
  const input = estimateSchema.parse(req.body.input)
  let snapshot
  try {
    snapshot = quote(input, config.policy, config.version)
  } catch (e) {
    fail(422, (e as Error).message)
  }
  if (req.body.save !== true) return res.json(snapshot)
  const org = await validOrg(req.body.org)
  if (snapshot.payable <= 0) fail(422, 'Enter a positive development amount')
  if (snapshot.requiresApproval && (!input.reason || req.body.approve !== true))
    fail(422, 'Administrator approval and reason required')
  let research
  if (input.credit) {
    research = await Research.findOne({ _id: id.parse(req.body.research), org: org.id }).orFail()
    if (
      input.credit > creditCap(config.policy, research.paid) ||
      Date.now() > research.paidOn.getTime() + config.policy.creditDays * day ||
      (await Proposal.exists({ credit: research.id }))
    )
      fail(422, 'Research credit unavailable')
  }
  const scenario = await Scenario.create({
    org: org.id,
    version: config.version,
    policy: config.policy,
    name: note.parse(req.body.name),
    scope: note.parse(req.body.scope),
    snapshot,
    research: research?.id,
    createdBy: res.locals.user.id,
  })
  if (snapshot.requiresApproval)
    await Override.create({
      scenario: scenario.id,
      reason: input.reason,
      createdBy: res.locals.user.id,
    })
  await audit(
    res.locals.user.id,
    snapshot.requiresApproval ? 'Approved exception' : 'Saved estimate',
    scenario.id,
    input.reason,
  )
  res.json(scenario)
}
function publicFinancials(s: any) {
  const q = s.snapshot,
    p = s.policy
  const lines: Record<string, string> = {
    'Development investment': usd(q.price),
    'Negotiated discount': usd(q.input.discount),
    'Research credit': usd(q.input.credit),
    Payable: usd(q.payable),
    'Payment milestones': q.schedule
      ? scheduleText(q.schedule)
      : milestones.map((k, i) => k + '   ' + usd(q.milestones[i])).join('\n'),
    'Defect warranty': p.warrantyDays + ' days',
  }
  if (q.feature) {
    lines['Selected service'] = q.feature.service
    lines['Ownership model'] = ['Complete Independence', ...plans][q.feature.plan]
    lines['Included release'] = s.scope
  }
  lines['Complete Independence'] =
    'No monthly OAH service charge. You manage hosting, maintenance, updates and backups. Operating costs remain your responsibility.'
  if (p.offer) {
    const services = table(p, q.tier)
    lines['Pricing version'] = String(s.version)
    for (const [k, v] of Object.entries(p.offer.terms))
      lines[commercialLabels[k as keyof typeof commercialLabels]] = String(v)
    lines['Additional charges'] = extras(p, q.tier)
      .map((x) =>
        [x.name, x.allowance, x.method, x.unit, x.trigger, x.handling, x.approval].join(' · '),
      )
      .join('\n')
    for (const [k, v] of Object.entries(services))
      if (!k.includes('OAH base'))
        lines['Service · ' + k] = v.every((x) => x === v[0])
          ? v[0]
          : v.map((val, i) => ['Independent', ...plans][i] + ' · ' + val).join(' / ')
  }
  plans.forEach((label, i) => {
    if (p.offer) {
      lines[label] =
        usd(q.recurring[i].monthly) + '/month · ' + usd(annual(q.recurring[i].monthly)) + '/year'
      return
    }
    const plan = p.plans[i]
    lines[label] =
      usd(q.recurring[i].monthly) +
      '/month. ' +
      plan.hours +
      ' support hours. Additional engineering ' +
      usd(plan.additional) +
      '/hour. ' +
      [
        plan.allowances,
        plan.response,
        plan.retention,
        plan.monitoring,
        plan.specification,
        plan.availability,
        plan.overages,
      ].join(' · ')
  })
  return lines
}
function clientView(p: any) {
  return {
    id: p.id,
    number: p.number,
    revision: p.revision,
    status: p.status,
    content: p.content,
    expires: p.expires,
    decision: p.decision,
  }
}
export async function listForClient(org: string, preview = false) {
  if (!preview)
    await Proposal.updateMany(
      { org, status: { $in: ['Sent', 'Viewed'] }, expires: { $lte: new Date() } },
      { status: 'Expired' },
    )
  return (
    await Proposal.find({
      org,
      status: { $in: ['Sent', 'Viewed', 'Accepted', 'Declined', 'Expired'] },
    }).sort({ createdAt: -1 })
  ).map((p) => {
    const view = clientView(p)
    if (preview && ['Sent', 'Viewed'].includes(view.status) && view.expires <= new Date())
      view.status = 'Expired'
    return view
  })
}
export function proposalPdf(p: any) {
  return document('Proposal ' + p.number + ' / v' + p.revision, Object.entries(p.content))
}
export const draftProposal: RequestHandler = async (req, res) => {
  const s = await Scenario.findById(id.parse(req.body.scenario)).orFail()
  const org = await validOrg(s.org)
  const fields = z.array(note).length(sections.length).parse(req.body.fields)
  const expires = new Date(Date.now() + day * s.policy.validDays)
  if (s.research) {
    const research = await Research.findOne({ _id: s.research, org: s.org }).orFail()
    expires.setTime(
      Math.min(expires.getTime(), research.paidOn.getTime() + s.policy.creditDays * day),
    )
    if (expires.getTime() <= Date.now()) fail(422, 'Research credit expired')
  }
  const content = {
    Client: org.name,
    Issued: new Date().toISOString().slice(0, 10),
    Expires: expires.toISOString().slice(0, 10),
    ...Object.fromEntries(sections.map((key, i) => [key, fields[i]])),
    ...publicFinancials(s),
  }
  const actor = res.locals.user.id
  const p = req.body.previous
    ? await Proposal.findOneAndUpdate(
        {
          _id: id.parse(req.body.previous),
          org: org.id,
          revision: z.number().int().parse(req.body.revision),
          status: {
            $in: ['Draft', 'Internal review', 'Approved', 'Sent', 'Viewed', 'Expired', 'Declined'],
          },
        },
        {
          $set: { content, scenario: s.id, status: 'Draft', expires, updatedBy: actor },
          $unset: { link: 1, decision: 1, privateReason: 1 },
          $inc: { revision: 1 },
        },
        { returnDocument: 'after' },
      ).orFail()
    : await Proposal.create({
        number: 'OAH-' + token().slice(0, 12).toUpperCase(),
        scenario: s.id,
        org: org.id,
        content,
        revision: 1,
        status: 'Draft',
        expires,
        createdBy: actor,
      })
  await Version.create({
    proposal: p.id,
    revision: p.revision,
    snapshot: clientView(p),
    createdBy: actor,
  })
  await audit(actor, 'Proposal draft v' + p.revision, p.id)
  res.json(clientView(p))
}
export const proposalHistory: RequestHandler = async (req, res) =>
  res.json(await Version.find({ proposal: id.parse(req.params.id) }).sort({ createdAt: -1 }))
export const downloadProposal: RequestHandler = async (req, res) =>
  res.type('pdf').send(await proposalPdf(await Proposal.findById(id.parse(req.params.id)).orFail()))
export const changeProposalStatus: RequestHandler = async (req, res) => {
  const status = z
    .enum(['Internal review', 'Approved', 'Sent', 'Superseded'])
    .parse(req.body.status)
  const prior = {
    'Internal review': ['Draft'],
    Approved: ['Internal review'],
    Sent: ['Approved'],
    Superseded: ['Sent', 'Viewed', 'Approved', 'Draft', 'Internal review'],
  }[status]
  const link = token()
  const recipient = status === 'Sent' ? z.email().parse(req.body.recipient) : ''
  const p = await Proposal.findOneAndUpdate(
    {
      _id: id.parse(req.params.id),
      revision: z.number().int().parse(req.body.revision),
      status: { $in: prior },
      expires: { $gt: new Date() },
    },
    { status, updatedBy: res.locals.user.id, ...(recipient ? { link: digest(link) } : {}) },
    { returnDocument: 'after' },
  ).orFail()
  await audit(res.locals.user.id, 'Proposal ' + status, p.id, recipient)
  await Version.create({
    proposal: p.id,
    revision: p.revision,
    snapshot: clientView(p),
    createdBy: res.locals.user.id,
  })
  const delivery = recipient
    ? await mail(
        recipient,
        'Old Alex Hub proposal ' + p.number,
        'Review this private proposal before ' +
          p.expires.toISOString() +
          ' at ' +
          origin +
          '/proposal#' +
          link,
      )
    : undefined
  res.json({ status, delivery })
}
export async function respond(p: any, raw: unknown, actor: string) {
  const { status, name, hosting, reason } = z
    .object({
      status: z.enum(['Accepted', 'Declined']),
      name: note,
      hosting: z.enum(
        Object.hasOwn(p.content, 'Complete Independence')
          ? [...plans, 'Complete Independence']
          : plans,
      ),
      reason: z.string().max(2000).optional(),
    })
    .parse(raw)
  const scenario = await Scenario.findById(p.scenario).orFail()
  if (
    status === 'Accepted' &&
    scenario.snapshot?.feature &&
    hosting !== ['Complete Independence', ...plans][scenario.snapshot.feature.plan]
  )
    fail(422, 'Request a revised proposal before changing the ownership model.')
  const decision = {
    status,
    name,
    hosting,
    at: new Date(),
    revision: p.revision,
    content: p.content,
  }
  const result = await Proposal.findOneAndUpdate(
    {
      _id: p.id,
      revision: p.revision,
      status: { $in: ['Sent', 'Viewed'] },
      expires: { $gt: new Date() },
    },
    {
      status,
      decision,
      privateReason: reason,
      ...(status === 'Accepted' && scenario.research ? { credit: scenario.research } : {}),
    },
    { returnDocument: 'after' },
  ).orFail()
  await Version.create({
    proposal: p.id,
    revision: p.revision,
    snapshot: clientView(result),
    createdBy: actor,
  })
  await audit(actor, 'Proposal ' + status, p.id)
  if (status === 'Accepted')
    await mail(
      office,
      'Proposal acceptance | ' + p.number,
      name + ' accepted ' + hosting,
      undefined,
      { key: 'accepted:' + p.id },
    )
  return clientView(result)
}
export const reviewProposal: RequestHandler = async (req, res) => {
  const link = digest(z.string().length(64).parse(req.body.link))
  const p = await Proposal.findOne({
    link,
    status: { $in: ['Sent', 'Viewed'] },
    expires: { $gt: new Date() },
  }).orFail()
  if (req.body.decision) return res.json(await respond(p, req.body.decision, 'proposal link'))
  if (p.status === 'Sent') {
    await Proposal.updateOne({ _id: p.id, status: 'Sent', link }, { status: 'Viewed' })
    await audit('proposal link', 'Viewed', p.id)
    p.status = 'Viewed'
  }
  res.json(clientView(p))
}
export const inquiryEstimate: RequestHandler = async (req, res) => {
  const lead = await Lead.findById(id.parse(req.params.id)).orFail()
  const saved = lead.inquiry?.pricing
  const active = await current()
  const p = prepare(active.policy)
  if (
    !p.offer.release ||
    !saved?.selection?.design ||
    saved.preview ||
    saved.version !== active.version ||
    readiness(p).length
  )
    fail(422, 'Review the current approved feature policy and obtain an updated selection.')
  const r = calculate(p, active.version, saved.selection)
  const a = r.selection
  if (
    !r.gross ||
    r.balance === null ||
    !r.release ||
    !a.design ||
    r.reference !== saved.reference ||
    req.body.confirm !== true
  )
    fail(422, 'Review the selected plan, scope and pricing before continuing.')
  const effort = build(
    p,
    r.tier,
    a.company ? quote({ ...blank, company: a.company }, p).size! : p.size[r.tier],
    a.design,
    a.company?.users,
  )
  const reserve = p.offer.release.reserve
  const company =
    a.company ??
    Object.fromEntries(dimensions.map((k, i) => [k, r.tier ? p.bounds[i][r.tier - 1] : i ? 1 : 0]))
  const input = {
    ...structuredClone(blank),
    company,
    inHours: true,
    overridePrice: r.gross,
    reason: 'Reviewed feature estimate ' + r.reference,
    discount: r.discount,
  }
  input.hours[4] = money(new D(effort.hours))
  input.expenses[0] = money(D.sum(...reserve.slice(1).map((n) => n ?? 0)))
  input.researchCost = reserve[0]!
  let research
  if (req.body.research) {
    research = await Research.findOne({ _id: id.parse(req.body.research), org: lead.org }).orFail()
    if (
      !r.applied ||
      Date.now() > research.paidOn.getTime() + p.creditDays * day ||
      (await Proposal.exists({ credit: research.id }))
    )
      fail(422, 'Credit unavailable.')
    input.credit = Math.min(r.applied, creditCap(p, research.paid))
  }
  const q = quote(input, p, active.version)
  if (q.payable < q.minimum || q.tier !== r.tier) fail(422, 'Review delivery costs and tier.')
  const service =
    r.options[a.plan].name +
    ' · ' +
    usd(r.options[a.plan].monthly) +
    '/month base · ' +
    (a.plan && a.design.contract ? '12 months' : 'No fixed term')
  const scope = [
    ...r.release.items.map((v) => v.name + ' × ' + v.count + ' · ' + v.scope),
    ...r.release.deferred.map((x) => 'Deferred · ' + x),
    ...r.release.review.map((x) => 'Excluded pending review · ' + x),
  ].join('\n')
  const row = await Scenario.create({
    org: lead.org,
    version: active.version,
    policy: p,
    name: r.reference,
    scope,
    snapshot: {
      ...q,
      feature: { reference: r.reference, service, plan: a.plan, contract: a.design.contract },
    },
    research: research?.id,
    createdBy: res.locals.user.id,
  })
  await audit(res.locals.user.id, 'Approved feature estimate', row.id, r.reference)
  res.json({ id: row.id })
}
