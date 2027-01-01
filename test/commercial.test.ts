import { beforeAll, afterAll, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server-core'
import mongoose from 'mongoose'
import request from 'supertest'
import { app } from '../app'
import { initialize, User, Session, Notification } from '../models/index'
import { records, StripeEvent } from '../models/operations'
import { cookie, digest, token } from '../middleware/security'
import { onboard, invite, newTicket, thread, tickets } from '../services/delivery'
import {
  agreements,
  invoices,
  confirmMilestone,
  settlement,
  invoiceMath,
  mutateInvoice,
  issue,
  payments,
} from '../services/billing'
import Stripe from 'stripe'
import { sample } from '../shared/comparison'
import { approvedRelease } from './pricingFixture'
import { Config, Lead } from '../models/index'
import { Scenario } from '../models/pricing'
import { calculate } from '../services/publicPricing'
import { example } from '../services/features'
import { alternatives, timeline, sla, defaults, add } from '../services/business'
import { tick, cycle, reportMonth } from '../services/jobs'
import { configuration, checkout, receive, setup } from '../services/stripe'
import { Attachment } from '../models/portal'
import { branded } from '../services/mail'
import { sendResend } from '../services/resend'
let db: MongoMemoryServer, org: string, project: string, client: any, admin: any, other: any
async function session(user: any) {
  const key = token()
  await Session.create({
    user: user.id,
    token: digest(key),
    csrf: 'token',
    expires: new Date(Date.now() + 3600000),
  })
  return { ...user.toObject(), id: user.id, auth: cookie + '=' + key }
}
const start = '2027-01-01'
const order = {
  company: 'Local',
  name: 'Test customer',
  email: 'test@example.test',
  phone: '',
  project: 'Portal',
  plan: 1,
  tier: 1,
  price: 2000,
  discount: 0,
  monthly: 2000,
  included: 15,
  terms: 7,
  approved: true,
  contract: false,
  start,
}
beforeAll(async () => {
  vi.stubEnv('STRIPE_ENABLED', 'false')
  db = await MongoMemoryServer.create({ binary: { version: '8.0.16' } })
  await mongoose.connect(db.getUri())
  await initialize()
  const result = await onboard(order, 'admin')
  org = result!.org
  project = (await records.Projects.findOne({ org }).orFail()).id
  client = await session(await User.findById(result!.user).orFail())
  admin = await session(
    await User.create({ role: 'admin', name: 'Office', email: 'office@example.test' }),
  )
  other = await session(
    await User.create({
      role: 'client',
      org: new mongoose.Types.ObjectId().toString(),
      email: 'other@example.test',
    }),
  )
}, 120000)
afterAll(async () => {
  vi.unstubAllEnvs()
  await mongoose.disconnect()
  await db?.stop()
})
it('builds delivery dates, rotates invitations, and restricts preview actions', async () => {
  expect(timeline(start)).toMatchObject({
    finish: '2027-01-30',
    refinement: '2027-03-01',
    billing: '2027-03-02',
  })
  expect(add('2027-01-31', 0, 1)).toBe('2027-02-28')
  expect(client.password).toBeUndefined()
  expect(client.reset).toHaveLength(64)
  expect(+client.resetUntil).toBeGreaterThan(Date.now())
  await invite(client, admin.id)
  expect((await User.findById(client.id)).reset).not.toBe(client.reset)
  expect(await Notification.findOne({ to: client.email }).select('+payload')).not.toHaveProperty(
    'payload',
    expect.anything(),
  )
  await expect(onboard(order, 'admin')).rejects.toThrow()
  expect(await records.Milestones.countDocuments({ org })).toBe(4)
  const path = '/api/admin/preview/' + org
  await request(app).get(path).set('Cookie', client.auth).expect(403)
  const { body: preview } = await request(app).get(path).set('Cookie', admin.auth).expect(200)
  expect(preview.preview).toBe(true)
  expect(preview.groups.Projects[0].name).toBe('Portal')
  expect(JSON.stringify(preview)).not.toMatch(/resetUntil|password|internal/)
  for (const path of [
    '/api/portal/tickets',
    '/api/portal/checkout/' + project,
    '/api/portal/autopay/' + project,
  ])
    await request(app)
      .post(path)
      .set('Cookie', admin.auth)
      .set('x-csrf-token', 'token')
      .send({})
      .expect(403)
})
it('observes business hours and holidays, protects threads and requires client approval', async () => {
  const friday = new Date('2027-01-08T21:30:00Z')
  expect(sla(friday, 1).responseDue.toISOString()).toBe('2027-01-08T22:00:00.000Z')
  expect(sla(friday, 3, { ...defaults, holidays: ['2027-01-11'] }).responseDue.toISOString()).toBe(
    '2027-01-12T17:30:00.000Z',
  )
  const { id } = await newTicket(
    { project, type: 'Bug', name: 'Issue', description: 'Test', priority: 1 },
    client,
  )
  await expect(thread(id, { action: 'Reply', body: 'test' }, other)).rejects.toThrow()
  await expect(thread(id, { action: 'Resolved' }, client)).rejects.toThrow()
  await thread(
    id,
    { action: 'Assess', classification: 'Warranty defect', due: '2027-04-02' },
    admin,
  )
  const row = await tickets.findById(id).orFail()
  expect(row.fields.responded).toBeTruthy()
  expect(row.fields.change.price).toBe(0)
  await thread(id, { action: 'Approve', revision: row.revision }, client)
  expect(await records.Deliverables.countDocuments({ org })).toBe(1)
  expect(await invoices.exists({ key: 'change:' + id })).toBeFalsy()
  await thread(id, { action: 'Resolved' }, admin)
  expect((await tickets.findById(id)).fields.resolved).toBeTruthy()
})
it('reconciles invoice lines, taxes, reductions, installments, notes, refunds and PDFs', async () => {
  expect(
    invoiceMath({
      org,
      project,
      type: 'Custom',
      items: [{ name: 'Item', qty: 2, rate: 60 }],
      discount: 15,
      credit: 5,
      tax: 6.5,
      due: start,
    }).amount,
  ).toBe(106.5)
  const first = await records.Milestones.findOne({ org, 'fields.due': start }).orFail()
  for (let i = 0; i < 2; i++) await confirmMilestone(first.id, admin.id)
  expect(await invoices.countDocuments({ org })).toBe(1)
  const inv = await invoices.findOne({ org }).orFail()
  expect(inv.number).toMatch(/^OAH-\d{4}-0001$/)
  expect((await settlement(inv)).balance).toBe(600)
  const path = '/api/billing/' + inv.id + '/pdf'
  await request(app).get(path).set('Cookie', other.auth).expect(404)
  await request(app).get(path).set('Cookie', client.auth).expect(200)
  const change = (action: string, amount: number, payment?: string) =>
    mutateInvoice(inv.id, { action, amount, payment, reason: 'adjustment' }, admin.id)
  expect(await change('Payment', 150)).toMatchObject({ status: 'Partially Paid', balance: 450 })
  expect(await change('Credit note', 50)).toMatchObject({ balance: 400 })
  expect(await change('Payment', 400)).toMatchObject({ balance: 0, status: 'Paid' })
  const row = await payments.findOne({ 'fields.invoice': inv.id, 'fields.amount': 400 }).orFail()
  expect(await change('Manual refund', 100, row.id)).toMatchObject({
    balance: 0,
    paid: 450,
    refunded: 100,
  })
  await expect(change('Payment', 10)).rejects.toThrow()
  const draft = await issue(
    {
      org,
      project,
      type: 'Custom',
      items: [{ name: 'Item', qty: 1, rate: 5 }],
      draft: true,
      due: start,
    },
    'example',
    admin.id,
  )
  expect((await settlement(draft)).status).toBe('Draft')
  expect(await mutateInvoice(draft.id, { action: 'Cancel' }, admin.id)).toMatchObject({
    status: 'Cancelled',
  })
})
it('runs weekly status and meeting reminders once per period', async () => {
  const date = new Date('2027-01-08T19:00:00Z')
  await tick(date)
  await tick(date)
  expect(
    await Notification.countDocuments({ subject: 'Weekly project update', status: 'Local' }),
  ).toBe(1)
  expect(
    await Notification.countDocuments({ subject: 'Schedule weekly meeting', status: 'Local' }),
  ).toBe(1)
})
it('bills on day 61 once, generates reports and fails closed without credentials', async () => {
  const a = await agreements.findOne({ org }).orFail()
  const lookup = { 'fields.agreement': a.id }
  await cycle(a, '2027-03-01')
  expect(await invoices.countDocuments(lookup)).toBe(0)
  await cycle(a, '2027-03-02')
  await cycle(a, '2027-03-02')
  expect(await invoices.countDocuments(lookup)).toBe(1)
  const inv = await invoices.findOne(lookup).orFail()
  expect(inv.fields.due).toBe('2027-03-09')
  expect(configuration().enabled).toBe(false)
  await expect(checkout(inv.id, org, client.id)).rejects.toThrow(/unavailable/)
  await reportMonth(a, '2027-03')
  expect(await Attachment.countDocuments({ org, shared: true })).toBe(1)
})
it('reconciles ACH, duplicate and stale webhooks, failed retries, returns, partial refunds and consent with a mock provider', async () => {
  vi.stubEnv('STRIPE_ENABLED', 'true')
  vi.stubEnv('STRIPE_MODE', 'test')
  vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_mock')
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', 'whsec_mock')
  vi.stubEnv('STRIPE_AUTOPAY_ENABLED', 'true')
  await request(app)
    .post('/api/stripe/webhook')
    .set('Stripe-Signature', 'invalid')
    .send({ id: 'fake' })
    .expect(400)
  const payload = JSON.stringify({
    id: 'evt_local',
    type: 'payment_method.detached',
    livemode: false,
    data: { object: { id: 'pm_none' } },
  })
  const header = new Stripe('sk_test_mock').webhooks.generateTestHeaderString({
    payload,
    secret: 'whsec_mock',
  })
  await request(app)
    .post('/api/stripe/webhook')
    .type('json')
    .set('Stripe-Signature', header)
    .send(payload)
    .expect(200)
  const a = await agreements.findOne({ org }).orFail()
  const inv = await invoices.findOne({ 'fields.agreement': a.id }).orFail()
  const state = async () => settlement(await invoices.findById(inv.id))
  let pi: any, si: any
  const fake: any = {
    paymentIntents: {
      create: vi.fn(
        async (params: any) =>
          (pi = {
            ...params,
            id: 'pi_bank',
            livemode: false,
            client_secret: 'test',
            status: 'requires_payment_method',
          }),
      ),
      retrieve: async () => pi,
    },
    disputes: { list: async () => ({ data: [{ amount: 150000, status: 'lost' }] }) },
    customers: { create: async () => ({ id: 'cus_test' }) },
    setupIntents: {
      create: async (params: any) =>
        (si = { ...params, id: 'seti_test', livemode: false, client_secret: 'test' }),
      retrieve: async () => si,
    },
  }
  const event = async (id: string, type: string, object = pi) =>
    receive(fake, { id, type, livemode: false, data: { object } } as any)
  await expect(checkout(inv.id, other.org, other.id, false, fake)).rejects.toThrow()
  await checkout(inv.id, org, client.id, false, fake)
  expect(pi.allowed_payment_method_types).toContain('us_bank_account')
  expect(pi.amount).toBe(200000)
  pi.last_payment_error = { code: 'failed' }
  await event('evt_1', 'payment_intent.payment_failed')
  expect((await state()).balance).toBe(2000)
  await checkout(inv.id, org, client.id, false, fake)
  expect(fake.paymentIntents.create).toHaveBeenCalledTimes(1)
  pi.status = 'processing'
  await event('evt_2', 'payment_intent.processing')
  expect((await state()).status).toBe('Processing')
  await expect(mutateInvoice(inv.id, { action: 'Payment', amount: 50 }, admin.id)).rejects.toThrow()
  pi.status = 'succeeded'
  pi.amount_received = pi.amount
  pi.latest_charge = {
    id: 'ch_test',
    payment_intent: pi.id,
    paid: true,
    currency: 'usd',
    amount: pi.amount,
    amount_refunded: 0,
    created: Math.floor(Date.now() / 1000),
    balance_transaction: { currency: 'usd', net: 199500, fee: 500 },
  }
  pi.currency = 'eur'
  await expect(event('evt_3', 'payment_intent.succeeded')).rejects.toThrow(/mismatch/)
  pi.currency = 'usd'
  for (let i = 0; i < 2; i++) await event('evt_3', 'payment_intent.succeeded')
  await event('evt_4', 'payment_intent.processing')
  expect(await StripeEvent.countDocuments({ event: 'evt_3' })).toBe(1)
  expect(await payments.countDocuments({ 'fields.intent': pi.id })).toBe(1)
  expect((await payments.findOne({ 'fields.intent': pi.id })).fields.fee).toBe(5)
  expect(await state()).toMatchObject({ status: 'Paid', balance: 0 })
  pi.latest_charge.amount_refunded = 50000
  await event('evt_5', 'charge.refunded', pi.latest_charge)
  expect(await state()).toMatchObject({ paid: 1500, refunded: 500, balance: 0 })
  pi.latest_charge.disputed = true
  await event('evt_6', 'charge.dispute.closed', { id: 'dp_test', payment_intent: pi.id })
  expect(await state()).toMatchObject({ paid: 0, balance: 1500 })
  await setup(a.id, client, true, fake)
  const enabled = async () => (await agreements.findById(a.id)).billing.enabled
  expect(await enabled()).toBe(false)
  si.status = 'succeeded'
  si.payment_method = 'pm_test'
  await event('evt_7', 'setup_intent.succeeded', si)
  expect(await enabled()).toBe(true)
  await setup(a.id, client, false, fake)
  await event('evt_8', 'setup_intent.succeeded', si)
  expect(await enabled()).toBe(false)
}, 20000)
it('sends branded HTML and a PDF through a mocked Resend endpoint', async () => {
  const email = {
    to: client.email,
    subject: 'Invoice',
    text: 'Details',
    html: branded('Invoice', '<unsafe>'),
    attachments: [{ filename: 'invoice.pdf', content: 'JVBERg==' }],
  }
  const result = await sendResend(
    { mode: 'resend', from: admin.email, key: 'test', endpoint: 'https://example.test/emails' },
    email,
    'invoice',
    async (_, opts) => {
      const body = JSON.parse(String(opts?.body))
      expect(body.html).toContain('&lt;unsafe&gt;')
      expect(body.attachments).toEqual(email.attachments)
      return Response.json({ id: 'accepted' })
    },
  )
  expect(result).toBe('accepted')
})
it('links the shared release to an approved estimate without issuing an unverified credit', async () => {
  const p = approvedRelease()
  await Config.create({
    version: 2,
    policy: p,
    state: 'Published',
    effective: new Date(),
    createdBy: 'test',
  })
  const pricing = calculate(p, 2, {
    tier: 1,
    design: { ...example, products: [1, 2], contract: true },
    plan: 2,
  })
  const lead = await Lead.create({ org, fingerprint: 'handoff', inquiry: { pricing } })
  const path = '/api/admin/estimate/inquiry/' + lead.id
  await request(app)
    .post(path)
    .set('Cookie', client.auth)
    .set('x-csrf-token', 'token')
    .send({ confirm: true })
    .expect(403)
  const { body } = await request(app)
    .post(path)
    .set('Cookie', admin.auth)
    .set('x-csrf-token', 'token')
    .send({ confirm: true })
    .expect(200)
  const row = await Scenario.findById(body.id).orFail()
  expect(row.snapshot).toMatchObject({
    price: 1440,
    payable: 1152,
    input: { credit: 0, discount: 288 },
  })
  const { id } = await newTicket(
    { project, type: 'Enhancement', name: 'New feature', description: 'Reporting' },
    client,
  )
  await thread(
    id,
    { action: 'Assess', classification: 'New functionality', features: [12], due: '2027-04-02' },
    admin,
  )
  const ticket = await tickets.findById(id).orFail()
  expect(await invoices.countDocuments({ key: 'change:' + id })).toBe(0)
  await thread(id, { action: 'Approve', revision: ticket.revision }, client)
  expect(await invoices.countDocuments({ key: 'change:' + id })).toBe(1)
  await expect(
    thread(id, { action: 'Approve', revision: ticket.revision }, client),
  ).rejects.toThrow()
})
it('compares equivalent hours, one-time supplier setup and negative savings', () => {
  const r = alternatives({
    base: { ...sample, years: 3, monthly: 100, implementation: 3000, maintenance: 300, delay: 2 },
    hours: 10,
    hourly: 70,
    benefits: 30,
    management: 15,
    infrastructure: 10,
    outsourced: 175,
    setup: 1000,
  })
  expect(r.loaded).toBe(1000)
  expect(r.hiring).toBe(1025)
  expect(r.rows.map((row) => row.list[2])).toEqual([3600, 36900, 8200, 13200])
  expect(r.rows[2].crossing).toBeNull()
  expect(r.rows[0].saving).toBe(-9600)
})
