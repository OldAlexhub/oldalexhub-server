import { example } from '../services/features'
import { Config } from '../models/index'
import { approvedRelease, reviewed } from './pricingFixture'
import { beforeAll, afterAll, expect, it } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server-core'
import request from 'supertest'
import mongoose from 'mongoose'
import { app } from '../app'
import { initialize, User, Lead, Discovery, Notification } from '../models/index'
import { hashPassword } from '../middleware/security'
import { blank, defaults } from '../services/pricingEngine'
import { sections } from '../shared/proposal'
import { Scenario, Proposal } from '../models/pricing'
import { digest, token } from '../middleware/security'
import { sample } from '../shared/comparison'
import { syncAdministrator } from '../services/administrator'
import { Secret, TOTP } from 'otpauth'
let db: MongoMemoryServer
const admin = request.agent(app),
  client = request.agent(app)
let csrf = '',
  org = '',
  other = ''
const secret = 'local-only-random-' + crypto.randomUUID()
const answers = {
  eligibility: 'None of the above',
  company: 'Test',
  industry: 'Retail',
  employees: '10',
  locations: '1',
  country: 'US',
  problem: 'Testing',
  outcome: 'Less time',
  name: 'Test',
  email: 'test@example.test',
  consent: true,
  method: 'Email',
}
beforeAll(async () => {
  db = await MongoMemoryServer.create({ binary: { version: '8.0.16' } })
  await mongoose.connect(db.getUri())
  await initialize()
  const password = await hashPassword(secret)
  org = new mongoose.Types.ObjectId().toString()
  other = new mongoose.Types.ObjectId().toString()
  for (const [role, a] of [
    ['admin', admin],
    ['client', client],
  ] as const) {
    const email = role + '@example.test'
    await User.create({ email, role, password, org: role === 'admin' ? undefined : org })
    await a.post('/api/auth/login').send({ email, secret }).expect(200)
  }
  csrf = (await admin.get('/api/me')).body.csrf
}, 120000)
afterAll(async () => {
  await mongoose.disconnect()
  await db.stop()
})
it('blocks unauthenticated, cross-role, cross-site and missing CSRF access', async () => {
  await request(app).get('/api/admin/overview').expect(401)
  await client.get('/api/admin/overview').expect(403)
  await admin.post('/api/admin/organizations').send({ name: 'a' }).expect(403)
  await admin
    .post('/api/admin/organizations')
    .set('origin', 'https://untrusted.test')
    .set('x-csrf-token', csrf)
    .send({ name: 'a' })
    .expect(403)
})
it('validates intake and creates one classified lead, contact and two local notifications', async () => {
  await request(app)
    .post('/api/intake')
    .send({ ...answers, consent: false })
    .expect(400)
  for (let i = 0; i < 2; i++) await request(app).post('/api/intake').send(answers).expect(202)
  expect(await Lead.countDocuments()).toBe(1)
  expect(await Notification.countDocuments({ status: 'Local' })).toBe(2)
  expect((await Discovery.findOne())?.classification.score).toBe(1)
  const overview = await admin.get('/api/admin/overview').expect(200)
  expect(overview.body.contacts).toHaveLength(1)
  const path = '/api/admin/leads/' + overview.body.leads[0]._id
  await admin
    .patch(path)
    .set('x-csrf-token', csrf)
    .send({
      stage: 'Qualified',
      note: 'Review requested',
      kind: 'Call',
      assigned: '',
      tags: '',
      followUp: '',
      value: 100,
    })
    .expect(200)
  expect((await admin.get(path)).body.activity[0].kind).toBe('Call')
})
it('serves a comparison PDF', async () => {
  const r = await request(app).post('/api/comparison.pdf').send(sample).expect(200)
  expect(r.body.toString('ascii', 0, 4)).toBe('%PDF')
})
it('keeps unapproved pricing off public hosts and out of forwarded requests', async () => {
  const base = '/api/public/pricing'
  const result = await request(app).get(base).set('Host', 'public.example.test').expect(503)
  expect(result.body.error).toContain('approval')
  await request(app)
    .post(base + '/estimate')
    .set('Forwarded', 'for=192.0.2.1')
    .send({ tier: 1 })
    .expect(503)
  await request(app)
    .post(base + '/pdf')
    .set('Host', 'public.example.test')
    .send({ tier: 1 })
    .expect(503)
})
it('preserves versions and approves a client-safe proposal with a single research credit', async () => {
  const post = (path: string, body: object) =>
    admin
      .post('/api/admin/' + path)
      .set('x-csrf-token', csrf)
      .send(body)
  const org = (await post('organizations', { name: 'Test org' })).body._id
  const research = (
    await post('research', {
      org,
      name: 'Study',
      progress: 'Complete',
      paid: 100,
      paidOn: new Date().toISOString().slice(0, 10),
      shared: true,
    })
  ).body._id
  const values = {
    org,
    research,
    save: true,
    name: 'Baseline',
    scope: 'Scheduling',
    input: {
      ...blank,
      company: { employees: 10, users: 2 },
      credit: 100,
      hours: [100, ...blank.hours.slice(1)],
    },
  }
  await post('estimate', values).expect(422)
  const expired = (
    await post('research', {
      org,
      name: 'Earlier study',
      progress: 'Complete',
      paid: 100,
      paidOn: '2001-01-01',
      shared: true,
    }).expect(200)
  ).body._id
  const denied = await post('estimate', {
    ...values,
    research: expired,
    approve: true,
    input: { ...values.input, reason: 'Check expired credit' },
  }).expect(422)
  expect(denied.body.error).toBe('Research credit unavailable')
  const scenario = (
    await post('estimate', {
      ...values,
      approve: true,
      input: { ...values.input, reason: 'Approved for test' },
    }).expect(200)
  ).body
  const invalid = (await post('policy', { policy: defaults })).body
  await post('policy/' + invalid._id + '/publish', {}).expect(422)
  const preview = (
    await post('policy/preview', {
      policy: reviewed(),
      selection: { tier: 0, solution: 0 },
    }).expect(200)
  ).body
  expect(preview.issues).toEqual([])
  expect(preview.active[0].monthly[1]).toBe(120)
  expect(preview.rates[0].monthly[1]).toBe(125)
  expect(preview.proposed.low).toBe(1500)
  const policy = (await post('policy', { policy: { ...reviewed(), developmentMargin: 0.5 } })).body
  await post('policy/' + policy._id + '/publish', {}).expect(200)
  expect((await Scenario.findById(scenario._id))?.snapshot.minimum).toBe(10000)
  const paid = (
    await post('research', {
      org,
      name: 'Small project',
      progress: 'Complete',
      paid: 500,
      paidOn: new Date().toISOString().slice(0, 10),
      shared: true,
    }).expect(200)
  ).body
  const projected = (
    await request(app)
      .post('/api/public/pricing/estimate')
      .send({ tier: 1, investment: 20000 })
      .expect(200)
  ).body
  const priced = (
    await post('estimate', {
      ...values,
      research: paid._id,
      approve: true,
      input: {
        ...values.input,
        company: { employees: 11, users: 6 },
        overridePrice: 20000,
        credit: 500,
        reason: 'Verify published example',
      },
    }).expect(200)
  ).body
  expect(priced.snapshot.schedule).toEqual(
    projected.schedule.map(
      ({ percent, gross, credit, discount, due, remaining }: Record<string, number>) => ({
        percent,
        gross,
        credit,
        discount,
        due,
        remaining,
      }),
    ),
  )
  const proposal = (await post('proposals', { scenario: priced._id, fields: sections }).expect(200))
    .body
  expect(proposal.content['Payment milestones']).toContain('Due $5,500.00')
  expect(proposal.content['Fully managed']).toContain('$3,588.00/year')
  expect(proposal.content['Complete Independence']).toBeTruthy()
  expect(JSON.stringify(proposal.content)).not.toMatch(/private test|margin|profitability/i)
  await admin.get('/api/admin/proposals/' + proposal.id + '/pdf').expect(200)
  for (let n = 0; n < 2; n++) {
    const p = (await post('proposals', { scenario: scenario._id, fields: sections }).expect(200))
      .body
    const path = 'proposals/' + p.id
    await admin.get('/api/admin/' + path + '/pdf').expect(200)
    for (const status of ['Internal review', 'Approved', 'Sent'])
      await post(path + '/status', { status, revision: 1, recipient: answers.email }).expect(200)
    const link = token()
    await Proposal.findByIdAndUpdate(p.id, { link: digest(link) })
    const view = await request(app).post('/api/proposal').send({ link }).expect(200)
    expect(JSON.stringify(view.body)).not.toMatch(/minimum|profit|margin|snapshot/i)
    await request(app)
      .post('/api/proposal')
      .send({ link, decision: { status: 'Accepted', name: 'Alex', hosting: 'Fully managed' } })
      .expect(n === 0 ? 200 : 409)
  }
})
it('computes open invoice balance from payment records and validates project links', async () => {
  const post = (type: string, v: object) =>
    admin
      .post('/api/admin/records/' + type)
      .set('x-csrf-token', csrf)
      .send({ name: type, internal: 'private', description: 'public', shared: true, ...v })
  await (
    await import('../models/index')
  ).Organization.create([
    { _id: org, name: 'My org' },
    { _id: other, name: 'Other' },
  ])
  const r = await post('Projects', {
    org,
    status: 'Active',
    progress: 20,
    price: 700,
    start: '',
    finish: '',
    satisfaction: 0,
    scenario: '',
  }).expect(200)
  const invoice = { org, project: r.body._id, amount: 50, due: '' }
  await post('Invoices', { ...invoice, org: other }).expect(404)
  const bill = await post('Invoices', invoice).expect(200)
  await post('Payments', { org, invoice: bill.body._id, amount: 20, received: '' }).expect(200)
  const m = await admin.get('/api/admin/metrics').expect(200)
  expect(m.body.stats['Outstanding invoices ($)']).toBe(30)
})
it('isolates tickets, private fields and documents between organizations', async () => {
  const token = (await client.get('/api/me')).body.csrf
  await client
    .post('/api/portal/tickets')
    .set('x-csrf-token', token)
    .send({ org: other, name: 'Ticket', description: 'Request', type: 'Support' })
    .expect(200)
  const p = (await client.get('/api/portal').expect(200)).body
  expect(p.groups['Support Tickets']).toHaveLength(1)
  expect(p.groups.Invoices[0].balance).toBe(30)
  expect(JSON.stringify(p)).not.toMatch(/internal|private|price|cost|margin/i)
  const pdf = (await request(app).post('/api/comparison.pdf').send(sample)).body
  for (const company of [other, org]) {
    const url = '/api/admin/files?org=' + company + '&name=Report&kind=Report'
    await admin
      .post(url)
      .set('x-csrf-token', csrf)
      .type('application/pdf')
      .send(Buffer.from('bad'))
      .expect(400)
    const f = (
      await admin.post(url).set('x-csrf-token', csrf).type('application/pdf').send(pdf).expect(200)
    ).body
    await client.get('/api/files/' + f.id).expect(404)
    await admin
      .post('/api/admin/files/' + f.id)
      .set('x-csrf-token', csrf)
      .send({ shared: true })
      .expect(200)
    await client.get('/api/files/' + f.id).expect(company === org ? 200 : 404)
  }
  expect((await client.get('/api/portal')).body.files).toHaveLength(1)
})
it('keeps drafts private and gates legal publication', async () => {
  const post = (action: string) =>
    admin
      .post('/api/admin/content/pages')
      .set('x-csrf-token', csrf)
      .send({ slug: 'privacy', draft: { lines: ['Privacy', 'Details', 'Policy'] }, action })
  await post('Draft').expect(200)
  expect((await request(app).get('/api/content')).body.pages.privacy).toBeUndefined()
  await post('Publish').expect(422)
})
it('prevents reusing reset links and revokes the previous session', async () => {
  const account = await User.findOne({ role: 'client' }).orFail()
  const key = token()
  await User.findByIdAndUpdate(account.id, {
    reset: digest(key),
    resetUntil: new Date(Date.now() + 60000),
  })
  const data = { secret: crypto.randomUUID(), key }
  await request(app).post('/api/auth/reset').send(data).expect(200)
  await request(app).post('/api/auth/reset').send(data).expect(400)
  await client.get('/api/portal').expect(401)
})
it('syncs the environment administrator and revokes sessions on password changes', async () => {
  const env = { ADMIN_USERNAME: 'local-manager', ADMIN_PASSWORD: crypto.randomUUID() }
  const account = request.agent(app)
  const signIn = (secret: string) =>
    account.post('/api/auth/login').send({ username: env.ADMIN_USERNAME, secret })
  await syncAdministrator(env)
  await signIn('wrong').expect(401)
  await signIn(env.ADMIN_PASSWORD).expect(200)
  expect((await account.get('/api/me').expect(200)).body.role).toBe('admin')
  await syncAdministrator({ ...env, ADMIN_PASSWORD: crypto.randomUUID() })
  await account.get('/api/me').expect(401)
  await signIn(env.ADMIN_PASSWORD).expect(401)
  await syncAdministrator({})
  expect(await User.countDocuments({ environmentAdmin: true, password: { $exists: true } })).toBe(0)
  await expect(
    syncAdministrator({ ...env, NODE_ENV: 'production', ADMIN_PASSWORD: 'short' }),
  ).rejects.toThrow('14 characters')
}, 15000)
it('only requests a code for enrolled accounts and waits to create a session', async () => {
  const agent = request.agent(app)
  const key = new Secret()
  const email = 'enrolled@example.test'
  await User.create({ email, password: await hashPassword(secret), role: 'admin', mfa: key.base32 })
  const start = await agent.post('/api/auth/login').send({ email, secret }).expect(200)
  expect(start.body.challenge).toBe(true)
  await agent.get('/api/me').expect(401)
  await agent
    .post('/api/auth/login')
    .send({ email, secret, code: new TOTP({ secret: key }).generate() })
    .expect(200)
  await agent.get('/api/me').expect(200)
})
it('links one invited assessment to the qualified inquiry and sends two local messages per step', async () => {
  const input = {
    company: 'Sample',
    name: 'Chris',
    industry: 'Delivery',
    employees: '12',
    problem: 'Rekeying orders',
    email: 'inquiry@example.test',
    eligibility: 'None of the above',
    consent: true,
  }
  const url = '/api/intake/inquiry'
  await request(app)
    .post(url)
    .send({ ...input, consent: false })
    .expect(400)
  for (let i = 0; i < 2; i++) await request(app).post(url).send(input).expect(202)
  const lead = await Lead.findOne({ email: input.email }).orFail()
  expect(await Notification.countDocuments({ lead: lead.id, status: 'Local' })).toBe(2)
  const invite = () =>
    admin
      .post('/api/admin/leads/' + lead.id + '/discovery')
      .set('x-csrf-token', csrf)
      .send({})
  await invite().expect(404)
  await Lead.updateOne({ _id: lead.id }, { stage: 'Qualified' })
  const invitation = (await invite().expect(200)).body.key
  const submit = (email: string) =>
    request(app)
      .post('/api/intake')
      .send({ ...answers, ...input, invitation, email })
  await submit('wrong@example.test').expect(400)
  await submit(input.email).expect(202)
  await submit(input.email).expect(400)
  expect(await Lead.countDocuments({ email: input.email })).toBe(1)
  expect(await Discovery.countDocuments({ org: lead.org, lead: lead.id })).toBe(1)
  expect(await Notification.countDocuments({ lead: lead.id, status: 'Local' })).toBe(4)
})
it('revokes sessions', async () => {
  await admin.post('/api/auth/logout').set('x-csrf-token', csrf).send({}).expect(200)
  await admin.get('/api/me').expect(401)
})
it('serves only customer fields and checks selections, versions, PDF and consent', async () => {
  const base = '/api/public/pricing'
  const { body: catalog } = await request(app).get(base).expect(200)
  expect(catalog.preview).toBe(false)
  const count = await Lead.countDocuments()
  const choice = { tier: 1, investment: 20000, version: catalog.version }
  const { body: r } = await request(app)
    .post(base + '/estimate')
    .send(choice)
    .expect(200)
  expect(r.options[2].comparison[9].oah).toBe(55880)
  expect(JSON.stringify([r, catalog])).not.toMatch(
    /private test|minimumPrice|deliveryCost|multiplier|profit|margin|override|difficultyWeights/i,
  )
  const pdf = await request(app)
    .post(base + '/pdf')
    .send(r.selection)
    .expect(200)
  expect(pdf.headers['content-disposition']).toContain(r.reference)
  expect(pdf.body.toString('ascii', 0, 4)).toBe('%PDF')
  expect(await Lead.countDocuments()).toBe(count)
  for (const data of [
    { ...choice, tier: 6 },
    { company: { employees: 1 } },
    { company: { employees: 1, revenue: 12345 } },
    { tier: 1, company: { users: 4 } },
    { ...choice, initial: 1 },
    { ...choice, investment: 0 },
    { ...choice, extraHours: -2 },
  ]) {
    await request(app)
      .post(base + '/estimate')
      .send(data)
      .expect(400)
  }
  await request(app)
    .post(base + '/pdf')
    .send({ ...choice, version: 1 })
    .expect(409)
  const details = { ...answers, email: 'share@example.test', pricing: r.selection }
  await request(app).post('/api/intake/inquiry').send(details).expect(400)
  await request(app)
    .post('/api/intake/inquiry')
    .send({ ...details, sharePricing: true })
    .expect(202)
  expect((await Lead.findOne({ email: details.email }))?.inquiry.pricing.reference).toBe(
    r.reference,
  )
})
it('preserves the approved questionnaire snapshot on consent and rejects restricted inquiries', async () => {
  await Config.create({
    version: 100,
    state: 'Published',
    policy: approvedRelease(),
    effective: new Date(),
    createdBy: 'test',
  })
  const choice = {
    tier: 1,
    version: 100,
    plan: 1,
    design: { ...example, functions: [2], contract: true, systems: 1, frequency: 'Daily' },
  }
  const { body: r } = await request(app)
    .post('/api/public/pricing/estimate')
    .send(choice)
    .expect(200)
  expect(JSON.stringify(r)).not.toMatch(/deliveryCost|reserve|margin|minimumPrice|\bweights\b/)
  const data = {
    ...answers,
    email: 'design@example.test',
    pricing: r.selection,
    sharePricing: true,
  }
  await request(app)
    .post('/api/intake/inquiry')
    .send({ ...data, eligibility: 'Adult entertainment' })
    .expect(422)
  await request(app).post('/api/intake/inquiry').send(data).expect(202)
  const lead = await Lead.findOne({ email: data.email }).orFail()
  expect(lead.inquiry.pricing.selection.design).toEqual(choice.design)
  expect(lead.inquiry.pricing.reference).toBe(r.reference)
  expect(await Notification.countDocuments({ lead: lead.id, status: 'Local' })).toBe(2)
  expect(await Config.exists({ version: 1 })).toBeTruthy()
})
