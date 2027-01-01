import type { RequestHandler } from 'express'
import { Attachment } from '../models/portal'
import { z } from 'zod'
import { audit, Discovery, Organization, Lead } from '../models/index'
import { id, fail } from '../middleware/security'
import { visible } from '../shared/operations'
import { records } from '../models/operations'
import { paymentStatus } from './operations'
import { Proposal, Research } from '../models/pricing'
import { respond, proposalPdf, listForClient } from './pricing'
import { mail } from '../services/mail'
export const downloadFile: RequestHandler = async (req, res) => {
  const user = res.locals.user
  const file = await Attachment.findOne({
    _id: id.parse(req.params.id),
    ...(user.role === 'client' ? { shared: true, org: user.org } : {}),
  })
    .select('+bytes')
    .orFail()
  await audit(user.id, 'Downloaded document', file.id)
  res
    .attachment(file.name + '.pdf')
    .type('application/pdf')
    .send(file.bytes)
}
export const listFiles: RequestHandler = async (req, res) =>
  res.json(
    await Attachment.find({ org: id.parse(req.query.org) })
      .sort({ createdAt: -1 })
      .limit(100),
  )
export const uploadFile: RequestHandler = async (req, res) => {
  const org = id.parse(req.query.org)
  await Organization.findById(org).orFail()
  const lead = id.optional().parse(req.query.lead)
  if (lead) await Lead.findOne({ _id: lead, org }).orFail()
  const name = z
    .string()
    .regex(/^[a-zA-Z0-9 _-]{1,100}$/)
    .parse(req.query.name)
  const kind = z
    .enum(['Report', 'Ownership', 'Documentation', 'Deliverable', 'CRM'])
    .parse(req.query.kind)
  const b = req.body
  if (
    !Buffer.isBuffer(b) ||
    !b.subarray(0, 5).equals(Buffer.from('%PDF-')) ||
    !b.subarray(-1024).includes('%%EOF') ||
    /\/(JavaScript|JS|Launch|EmbeddedFile|OpenAction)\b/.test(b.toString('latin1'))
  )
    fail(400, 'Only passive PDF documents up to 5 MB are accepted')
  const doc = await Attachment.create({
    org,
    lead,
    name,
    kind,
    bytes: b,
    shared: false,
    createdBy: res.locals.user.id,
  })
  await audit(res.locals.user.id, 'Uploaded private PDF', doc.id)
  res.json({ id: doc.id })
}
export const shareFile: RequestHandler = async (req, res) => {
  const shared = z.boolean().parse(req.body.shared)
  const file = await Attachment.findOneAndUpdate(
    { _id: id.parse(req.params.id), kind: { $ne: 'CRM' } },
    { shared, updatedBy: res.locals.user.id },
  ).orFail()
  await audit(res.locals.user.id, shared ? 'Approved PDF' : 'Unshared PDF', file.id)
  res.json({ ok: true })
}
export const organizationPortal: RequestHandler = async (_req, res) => {
  const { org } = res.locals.user
  const groups: Record<string, unknown> = {}
  for (const [key, fields] of Object.entries(visible)) {
    const rows = await records[key]
      .find({ org, shared: true, archived: false })
      .sort({ createdAt: -1 })
      .limit(100)
    groups[key] = await Promise.all(
      rows.map(async (r) => ({
        name: r.name,
        description: r.description,
        ...Object.fromEntries(fields.map((k) => [k, r.fields[k]])),
        ...(key === 'Invoices' ? await paymentStatus(r) : {}),
      })),
    )
  }
  res.json({
    organization: (await Organization.findById(org)).name,
    groups,
    discovery: await Discovery.find({ org }).select('answers createdAt'),
    research: await Research.find({ org, shared: true }).select('name progress'),
    files: await Attachment.find({ org, shared: true }).select('name kind'),
    proposals: await listForClient(org),
  })
}
export const downloadProposal: RequestHandler = async (req, res) => {
  const p = await Proposal.findOne({
    _id: id.parse(req.params.id),
    org: res.locals.user.org,
    status: { $in: ['Sent', 'Viewed', 'Accepted', 'Declined', 'Expired'] },
  }).orFail()
  res.type('pdf').send(await proposalPdf(p))
}
export const respondToProposal: RequestHandler = async (req, res) => {
  const p = await Proposal.findOne({
    _id: id.parse(req.params.id),
    revision: z.number().int().parse(req.body.revision),
    org: res.locals.user.org,
  }).orFail()
  res.json(await respond(p, req.body, res.locals.user.id))
}
export const createTicket: RequestHandler = async (req, res) => {
  const { name, description, type } = z
    .object({
      name: z.string().trim().min(1).max(160),
      description: z.string().trim().min(1).max(4000),
      type: z.enum(['Support', 'Enhancement', 'Data export']),
    })
    .parse(req.body)
  const user = res.locals.user
  const ticket = await records['Support Tickets'].create({
    name,
    description,
    fields: { type, status: 'Open', reply: '' },
    org: user.org,
    shared: true,
    archived: false,
    createdBy: user.id,
    revision: 1,
  })
  await audit(user.id, 'Submitted ' + type, ticket.id)
  await mail(
    process.env.INTERNAL_EMAIL || 'staff@oah.test',
    'Client portal request',
    'Review ticket ' + ticket.id + ' in the administration workspace.',
  )
  res.json({ id: ticket.id })
}
