import Stripe from 'stripe'
import type { RequestHandler } from 'express'
import { randomUUID } from 'node:crypto'
import { Decimal as D } from 'decimal.js'
import { StripeEvent } from '../models/operations'
import { audit } from '../models/index'
import { id, fail, origin } from '../middleware/security'
import { notify, mail, office } from './mail'
import { today, locked } from './business'
import { settlement, receipt, invoices, payments, agreements } from './billing'
import { usd } from '../shared/comparison'

export function configuration(e = process.env) {
  const mode = e.STRIPE_MODE || 'test'
  const enabled =
    e.STRIPE_ENABLED === 'true' &&
    ['test', 'live'].includes(mode) &&
    e.STRIPE_SECRET_KEY?.startsWith('sk_' + mode + '_') === true &&
    e.STRIPE_WEBHOOK_SECRET?.startsWith('whsec_') === true &&
    (e.STRIPE_CURRENCY || 'usd') === 'usd' &&
    (mode === 'test' || origin.startsWith('https://'))
  return {
    enabled,
    mode,
    ach: e.STRIPE_ACH_ENABLED !== 'false',
    autopay: enabled && e.STRIPE_AUTOPAY_ENABLED === 'true',
  }
}
function provider() {
  if (!configuration().enabled)
    fail(422, 'Online payments unavailable. Contact info@oldalexhub.com.')
  return new Stripe(process.env.STRIPE_SECRET_KEY!, { maxNetworkRetries: 1, timeout: 12000 })
}
const cents = (value: number) => D.mul(value, 100).toNumber()
const methods = (): ('card' | 'us_bank_account')[] =>
  configuration().ach ? ['us_bank_account', 'card'] : ['card']
const ref = (x: any) => (typeof x === 'string' ? x : x?.id)
export async function setup(agreement: string, u: any, consent: boolean, client?: Stripe) {
  return locked('autopay:' + agreement, async () => {
    const row = await agreements
      .findOne({
        _id: agreement,
        org: u.org,
        archived: false,
        shared: true,
        'fields.status': 'Active',
      })
      .orFail()
    if (!consent) {
      row.billing = { customer: row.billing?.customer, enabled: false, disabledAt: new Date() }
      await row.save()
      await audit(u.id, 'Disabled automatic payment', row.id)
      return { enabled: false }
    }
    if (!configuration().autopay || !row.fields.period || !row.fields.project)
      fail(422, 'Automatic payments unavailable.')
    const stripe = client ?? provider()
    const customer =
      row.billing?.customer ??
      (
        await stripe.customers.create(
          { email: u.email, metadata: { org: u.org } },
          { idempotencyKey: 'customer:' + row.id },
        )
      ).id
    const attempt = randomUUID()
    const intent = await stripe.setupIntents.create(
      {
        customer,
        usage: 'off_session',
        allowed_payment_method_types: methods(),
        metadata: { agreement, org: u.org, attempt },
      },
      { idempotencyKey: attempt },
    )
    row.billing = {
      customer,
      attempt,
      setup: intent.id,
      enabled: false,
      consentAt: new Date(),
      by: u.id,
      monthly: row.fields.monthly,
    }
    await row.save()
    await audit(u.id, 'Authorized monthly setup for ' + usd(row.fields.monthly), agreement)
    return { secret: intent.client_secret }
  })
}
async function activate(stripe: Stripe, resource: string) {
  const intent = await stripe.setupIntents.retrieve(resource)
  const { agreement, org, attempt } = intent.metadata ?? {}
  if (
    !agreement ||
    intent.status !== 'succeeded' ||
    intent.livemode !== (configuration().mode === 'live')
  )
    return
  await locked('autopay:' + agreement, async () => {
    const a = await agreements.findOne({
      _id: id.parse(agreement),
      org,
      'billing.setup': intent.id,
      'billing.attempt': attempt,
      archived: false,
      'fields.status': 'Active',
    })
    if (
      !a ||
      a.billing.customer !== ref(intent.customer) ||
      !ref(intent.payment_method) ||
      !a.billing.consentAt
    )
      return
    a.billing = {
      ...a.billing,
      enabled: true,
      method: ref(intent.payment_method),
      mandate: ref(intent.mandate),
    }
    await a.save()
    await audit(a.billing.by, 'Automatic payment enabled', agreement)
    await notify(
      org,
      'Automatic payment enabled',
      a.name + ' · ' + usd(a.fields.monthly) + ' monthly. Disable future payments in Invoices.',
      intent.id,
    )
  })
}
export async function checkout(
  invoice: string,
  org: string,
  actor: string,
  auto = false,
  client?: Stripe,
) {
  return locked('invoice:' + invoice, async () => {
    const inv = await invoices
      .findOne({ _id: invoice, org, archived: false, shared: true })
      .orFail()
    const s = await settlement(inv)
    if (auto && (!s.balance || s.status === 'Processing' || s.status === 'Disputed')) return
    if (!s.balance || !['Issued', 'Overdue', 'Partially Paid'].includes(s.status))
      fail(422, 'This invoice cannot be paid now.')
    const stripe = client ?? provider()
    const b = inv.billing || {}
    if (auto && (b.intent || b.autoTried)) return
    if (
      b.attempt &&
      !b.intent &&
      b.started &&
      Date.now() - new Date(b.started).getTime() >= 86400000
    )
      fail(422, 'A previous attempt needs provider reconciliation.')
    if (!auto && b.auto && b.intent) fail(423, 'Automatic payment is awaiting reconciliation.')
    if (b.intent) {
      const intent = await stripe.paymentIntents.retrieve(b.intent)
      if (
        intent.amount !== cents(s.balance) ||
        intent.currency !== 'usd' ||
        intent.metadata.invoice !== invoice ||
        intent.metadata.org !== org
      )
        fail(422, 'Reconciliation required.')
      if (
        intent.status === 'requires_payment_method' ||
        intent.status === 'requires_confirmation' ||
        intent.status === 'requires_action'
      )
        return { secret: intent.client_secret }
      fail(422, 'Waiting for payment confirmation.')
    }
    if (b.attempt && b.auto !== auto) fail(423, 'Another payment attempt is in progress.')
    const a = auto
      ? await agreements.findOne({
          _id: inv.fields.agreement,
          org,
          'billing.enabled': true,
          'fields.status': 'Active',
          archived: false,
        })
      : null
    if (
      auto &&
      (!configuration().autopay || !a || a.billing.monthly !== s.balance || !a.billing.method)
    )
      return
    const attempt = b.attempt || randomUUID()
    const amount = cents(s.balance)
    if (amount < 50 || amount > 99999999) fail(422, 'Please contact us for a payment arrangement.')
    inv.billing = { ...b, attempt, amount, auto, started: b.started || new Date() }
    await inv.save()
    const params: Stripe.PaymentIntentCreateParams = {
      amount,
      currency: 'usd',
      allowed_payment_method_types: methods(),
      description: inv.name,
      metadata: { invoice, org, attempt },
      ...(a
        ? {
            customer: a.billing.customer,
            payment_method: a.billing.method,
            off_session: true,
            confirm: true,
          }
        : {}),
    }
    let intent: Stripe.PaymentIntent
    try {
      intent = await stripe.paymentIntents.create(params, { idempotencyKey: attempt })
    } catch (e) {
      const error = e as Stripe.errors.StripeError
      if (!error.payment_intent) {
        if (error.type === 'StripeInvalidRequestError' || error.type === 'StripeCardError') {
          inv.billing = { autoTried: auto, state: 'failed' }
          await inv.save()
          await failure(inv, attempt)
        }
        throw e
      }
      intent = error.payment_intent
    }
    inv.billing = {
      ...inv.billing,
      intent: intent.id,
      autoTried: auto || b.autoTried,
      state: intent.status === 'processing' || auto ? 'processing' : 'open',
    }
    await inv.save()
    await audit(actor, 'Payment intent created', invoice, intent.id)
    return auto ? { processing: true } : { secret: intent.client_secret }
  })
}
async function failure(inv: any, key: string) {
  const text =
    inv.name +
    ' · Payment was unsuccessful. Review your outstanding balance and retry in the client portal.'
  await Promise.all([
    notify(inv.org, 'Payment failure', text, 'failed:' + key),
    mail(office, 'Payment failure', text, undefined, { key: 'failed-admin:' + key }),
  ])
}
export async function syncIntent(stripe: Stripe, intentId: string, verified = false) {
  const first = await stripe.paymentIntents.retrieve(intentId)
  const { invoice, org, attempt } = first.metadata
  if (!invoice || !org || !attempt) return
  await locked('invoice:' + invoice, async () => {
    const inv = await invoices
      .findOne({ _id: id.parse(invoice), org: id.parse(org), archived: false })
      .orFail()
    const pi = await stripe.paymentIntents.retrieve(intentId, {
      expand: ['latest_charge.balance_transaction'],
    })
    const prior = await payments.findOne({ key: 'stripe:' + pi.id, org, 'fields.invoice': invoice })
    const b = inv.billing || {}
    const matches = b.attempt === attempt && (!b.intent || b.intent === pi.id)
    if (!matches && !prior) return
    if (
      pi.metadata.org !== org ||
      pi.metadata.invoice !== invoice ||
      pi.metadata.attempt !== attempt ||
      pi.currency !== 'usd' ||
      pi.amount !== (prior?.fields.expected ?? b.amount) ||
      pi.livemode !== (configuration().mode === 'live')
    )
      fail(422, 'Stripe amount, ownership or currency mismatch.')
    const charge = pi.latest_charge as Stripe.Charge | null
    if (pi.status === 'succeeded') {
      if (!prior && !verified) return
      if (
        !charge ||
        !charge.paid ||
        charge.currency !== 'usd' ||
        pi.amount_received !== pi.amount ||
        charge.amount !== pi.amount ||
        ref(charge.payment_intent) !== pi.id
      )
        fail(422, 'Unverified Stripe charge.')
      if (!prior && cents((await settlement(inv)).balance) !== pi.amount)
        fail(422, 'Outstanding balance changed.')
      const disputes =
        charge.disputed || prior?.fields.disputed || prior?.fields.reversed
          ? (await stripe.disputes.list({ charge: charge.id })).data
          : []
      const disputed = disputes.some((x) => !['won', 'lost', 'warning_closed'].includes(x.status))
      const reversed = disputes.filter((x) => x.status === 'lost').reduce((s, x) => s + x.amount, 0)
      const tx = charge.balance_transaction as Stripe.BalanceTransaction | null
      const gross = pi.amount / 100
      const fields = {
        invoice,
        provider: 'Stripe',
        intent: pi.id,
        charge: charge.id,
        expected: pi.amount,
        amount: Math.max(0, pi.amount - charge.amount_refunded - reversed) / 100,
        gross,
        disputed,
        reversed: reversed / 100,
        refund: charge.amount_refunded / 100,
        received: today(new Date(charge.created * 1000)),
        fee: tx?.currency === 'usd' ? tx.fee / 100 : undefined,
        chargeNet: tx?.currency === 'usd' ? tx.net / 100 : undefined,
        net:
          tx?.currency === 'usd' ? (tx.net - charge.amount_refunded - reversed) / 100 : undefined,
      }
      const payment = await payments.findOneAndUpdate(
        { key: 'stripe:' + pi.id },
        {
          $set: { fields },
          $setOnInsert: {
            org,
            createdBy: 'stripe',
            shared: true,
            archived: false,
            name: inv.name,
            revision: 1,
          },
        },
        { upsert: true, returnDocument: 'after' },
      )
      if (matches) {
        inv.billing = {
          state: disputed ? 'disputed' : reversed ? 'reversed' : 'confirmed',
          autoTried: b.autoTried,
        }
        await inv.save()
      }
      if (!reversed && !disputed && !charge.amount_refunded) await receipt(inv, payment)
      else {
        const key = 'adjust:' + pi.id + ':' + [reversed, disputed, charge.amount_refunded].join(':')
        const info =
          inv.name +
          ' · ' +
          (disputed ? 'Disputed' : reversed ? 'Returned payment' : 'Refund ' + usd(fields.refund))
        await Promise.all([
          notify(org, 'Payment update', info, key),
          mail(office, 'Payment adjustment', info, undefined, { key: key + ':admin' }),
        ])
      }
    } else if (matches) {
      if (pi.status === 'processing' || (pi.status === 'requires_action' && !b.auto)) {
        inv.billing = {
          ...b,
          intent: pi.id,
          state: pi.status === 'processing' ? 'processing' : 'open',
        }
        await inv.save()
        if (pi.status === 'processing')
          await notify(
            org,
            'Payment processing',
            inv.name + ' is awaiting bank confirmation.',
            'processing:' + pi.id,
          )
      } else if (
        pi.status === 'canceled' ||
        pi.status === 'requires_payment_method' ||
        pi.status === 'requires_action'
      ) {
        if (pi.status === 'requires_payment_method' && !b.auto && !pi.last_payment_error) return
        if (pi.status !== 'canceled' && b.auto) await stripe.paymentIntents.cancel(pi.id)
        if (pi.status === 'canceled' || b.auto)
          inv.billing = { state: 'failed', autoTried: b.autoTried || b.auto }
        else inv.billing = { ...b, state: 'failed' }
        await inv.save()
        if (pi.last_payment_error || b.auto) await failure(inv, pi.id + ':' + (charge?.id || ''))
      }
    }
    await audit('stripe', 'Reconciled ' + pi.status, invoice, pi.id)
  })
}
export const events = [
  'payment_intent.succeeded',
  'payment_intent.processing',
  'payment_intent.payment_failed',
  'payment_intent.canceled',
  'payment_intent.requires_action',
  'setup_intent.succeeded',
  'setup_intent.setup_failed',
  'setup_intent.canceled',
  'charge.updated',
  'charge.refunded',
  'charge.dispute.created',
  'charge.dispute.updated',
  'charge.dispute.closed',
  'charge.dispute.funds_reinstated',
  'charge.dispute.funds_withdrawn',
  'refund.updated',
  'refund.failed',
  'mandate.updated',
  'payment_method.detached',
]
export async function receive(stripe: Stripe, event: Stripe.Event) {
  if (event.livemode !== (configuration().mode === 'live')) fail(400, 'Wrong payment mode.')
  if (!events.includes(event.type)) return
  const obj: any = event.data.object
  await locked(
    'webhook:' + event.id,
    async () => {
      await StripeEvent.updateOne(
        { event: event.id },
        { $set: { state: 'Received', kind: event.type, resource: obj.id } },
        { upsert: true },
      )
      if (event.type.startsWith('setup_intent.')) {
        if (event.type === 'setup_intent.canceled')
          await agreements.updateOne(
            { 'billing.setup': obj.id, 'billing.enabled': false },
            { $unset: { 'billing.setup': 1 } },
          )
        else await activate(stripe, obj.id)
      } else if (event.type === 'payment_method.detached' || event.type === 'mandate.updated') {
        if (event.type === 'payment_method.detached' || obj.status === 'inactive')
          await agreements.updateMany(
            {
              [event.type === 'payment_method.detached' ? 'billing.method' : 'billing.mandate']:
                obj.id,
            },
            { $set: { 'billing.enabled': false }, $unset: { 'billing.setup': 1 } },
          )
      } else {
        const pi = event.type.startsWith('payment_intent.')
          ? obj.id
          : ref(obj.payment_intent) ||
            (obj.charge
              ? ref((await stripe.charges.retrieve(ref(obj.charge))).payment_intent)
              : null)
        if (pi) await syncIntent(stripe, pi, true)
      }
      await StripeEvent.updateOne({ event: event.id }, { state: 'Processed' })
    },
    true,
  )
}
export const webhook: RequestHandler = async (req, res) => {
  const stripe = provider()
  let event
  try {
    event = stripe.webhooks.constructEvent(
      req.body,
      req.get('stripe-signature') || '',
      process.env.STRIPE_WEBHOOK_SECRET!,
    )
  } catch {
    return res.sendStatus(400)
  }
  await receive(stripe, event)
  res.json({ received: true })
}
export async function reconcile(inv: any) {
  const stripe = provider()
  const intent = inv.billing?.intent
  if (!intent) return
  const p = await stripe.paymentIntents.retrieve(intent)
  if (
    ['requires_payment_method', 'requires_confirmation'].includes(p.status) &&
    Date.now() - p.created * 1000 > 86400000
  )
    await stripe.paymentIntents.cancel(intent)
  await syncIntent(stripe, intent)
}
export async function refund(payment: string, amount: number, actor: string) {
  return locked('refund:' + payment, async () => {
    const row = await payments
      .findOne({ _id: payment, 'fields.provider': 'Stripe', archived: false })
      .orFail()
    if (!amount || amount > row.fields.amount || row.fields.disputed) fail(422, 'Invalid refund.')
    const result = await provider().refunds.create(
      { payment_intent: row.fields.intent, amount: cents(amount) },
      { idempotencyKey: 'refund:' + payment + ':' + row.fields.refund + ':' + amount },
    )
    await audit(actor, 'Requested Stripe refund', payment, result.id)
  })
}
