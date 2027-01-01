import { Decimal as D } from 'decimal.js'
import { z } from 'zod'
import { records, Control } from '../models/operations'
import { audit, Organization } from '../models/index'
import { fail, id, origin } from '../middleware/security'
import { usd } from '../shared/comparison'
import { money } from './pricingEngine'
import { today, add, cash, locked, record } from './business'
import { document } from './pdf'
import { notify, mail, office } from './mail'
export const invoices = records.Invoices,
  payments = records.Payments,
  agreements = records['Maintenance Agreements']
export const invoiceInput = z.object({
  org: id,
  project: id,
  type: z.enum([
    'Research',
    'Development milestone',
    'Recurring maintenance',
    'Managed hosting',
    'Additional development',
    'Authorized expenses',
    'Custom',
  ]),
  due: z.iso.date(),
  items: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(200),
        qty: z.int().positive().max(10000),
        rate: cash,
      }),
    )
    .min(1)
    .max(80),
  discount: cash.default(0),
  credit: cash.default(0),
  tax: cash.max(100).default(0),
  draft: z.boolean().default(false),
  agreement: id.optional(),
})
export function invoiceMath(raw: unknown) {
  const v = invoiceInput.parse(raw)
  const subtotal = D.sum(...v.items.map((x) => D.mul(x.qty, x.rate)))
  const taxable = subtotal.minus(v.discount).minus(v.credit)
  if (taxable.lt(0) || subtotal.gt(1e9)) fail(422, 'Check invoice lines and reductions.')
  const taxAmount = money(taxable.mul(v.tax).div(100))
  return { ...v, subtotal: money(subtotal), taxAmount, amount: money(taxable.plus(taxAmount)) }
}
export async function nextNumber() {
  const prefix = (process.env.INVOICE_PREFIX || 'OAH') + '-' + today().slice(0, 4)
  const seq = await Control.findOneAndUpdate(
    { key: 'counter:' + prefix },
    { $inc: { sequence: 1 } },
    { upsert: true, returnDocument: 'after' },
  )
  return prefix + '-' + String(seq.sequence).padStart(4, '0')
}
export async function settlement(inv: any, date = today()) {
  const rows = await payments.find({ org: inv.org, 'fields.invoice': inv.id, archived: false })
  const paid = money(rows.reduce((v, r) => v.plus(r.fields.amount), new D(0)))
  const refunded = money(rows.reduce((v, r) => v.plus(r.fields.refund || 0), new D(0)))
  const f = inv.fields,
    b = inv.billing || {}
  const open = D.max(
    0,
    new D(f.amount)
      .sub(paid)
      .sub(f.note || 0)
      .sub(refunded),
  )
  const status = f.cancelled
    ? 'Cancelled'
    : !inv.shared && inv.key
      ? 'Draft'
      : rows.some((r) => r.fields.disputed)
        ? 'Disputed'
        : refunded > 0 && !paid && open.eq(0)
          ? 'Refunded'
          : open.eq(0)
            ? 'Paid'
            : b.state === 'processing'
              ? 'Processing'
              : paid
                ? 'Partially Paid'
                : f.due && f.due < date
                  ? 'Overdue'
                  : 'Issued'
  return {
    paid,
    refunded,
    status,
    balance: f.cancelled ? 0 : money(open),
    overdue: !!(f.due && f.due < date && open.gt(0) && !f.cancelled),
  }
}
export async function invoicePdf(inv: any, payment?: any) {
  const f = inv.fields,
    s = await settlement(inv),
    org = await Organization.findById(inv.org)
  const lines: [string, string][] = [
    ['Customer', org?.name || ''],
    ['Invoice', inv.number || inv.name],
    ['Project', f.projectName || inv.description || inv.name],
    ['Status', s.status],
  ]
  if (payment)
    lines.push(
      ['Payment reference', payment.id],
      ['Received', payment.fields.received],
      ['Amount received', usd(payment.fields.gross ?? payment.fields.amount)],
      ['Refunds', usd(payment.fields.refund || 0)],
    )
  else {
    for (const r of f.items || [])
      lines.push([r.name, r.qty + ' x ' + usd(r.rate) + ' = ' + usd(money(D.mul(r.qty, r.rate)))])
    lines.push(
      ['Discount / Research credit', usd(f.discount || 0) + ' / ' + usd(f.credit || 0)],
      ['Tax', usd(f.taxAmount || 0)],
      ['Total', usd(f.amount)],
      ['Credit notes', usd(f.note || 0) + ' ' + (f.noteReason || '')],
      ['Payments / refunds', usd(s.paid) + ' / ' + usd(s.refunded)],
      ['Due date', f.due || 'By agreement'],
    )
  }
  lines.push(['Balance', usd(s.balance)], ['Contact', 'info@oldalexhub.com'])
  return document(payment ? 'Payment receipt' : 'Invoice ' + (inv.number || ''), lines)
}
export async function sendBill(inv: any, reason = 'Invoice issued', suffix = 'issued') {
  const s = await settlement(inv)
  if (!inv.shared || !s.balance || ['Cancelled', 'Disputed', 'Processing'].includes(s.status))
    return
  await notify(
    inv.org,
    reason + ' | ' + inv.name,
    inv.name +
      ' · ' +
      (inv.fields.projectName || inv.description) +
      '\nAmount due ' +
      usd(s.balance) +
      '\nDue ' +
      inv.fields.due,
    inv.id + ':' + suffix,
    {
      attachment: await invoicePdf(inv),
      filename: (inv.number || 'Invoice') + '.pdf',
      action: { label: 'Pay Invoice', url: origin + '/portal?invoice=' + inv.id },
    },
  )
}
export async function issue(raw: unknown, key: string, actor: string) {
  const f = invoiceMath(raw)
  const project = await records.Projects.findOne({
    _id: f.project,
    org: f.org,
    archived: false,
  }).orFail()
  const existing = await invoices.findOne({ key })
  if (existing) {
    if (existing.org !== f.org || existing.fields.project !== f.project)
      fail(409, 'This identifier is already in use.')
    await sendBill(existing)
    return existing
  }
  const number = await nextNumber()
  const inv = await invoices.create({
    org: f.org,
    key,
    number,
    name: number,
    fields: { ...f, projectName: project.name },
    description: f.type + ' · ' + project.name,
    shared: !f.draft,
    archived: false,
    createdBy: actor,
    revision: 1,
  })
  await audit(actor, 'Invoice ' + (f.draft ? 'drafted' : 'issued'), inv.id, number)
  await sendBill(inv)
  return inv
}
export async function receipt(inv: any, pay: any) {
  const key = 'receipt:' + pay.id
  const text =
    inv.name +
    ' · ' +
    usd(pay.fields.gross ?? pay.fields.amount) +
    ' received on ' +
    pay.fields.received
  await notify(inv.org, 'Payment receipt | ' + inv.name, text, key, {
    attachment: await invoicePdf(inv, pay),
    filename: 'Receipt.pdf',
  })
  await mail(office, 'Payment received | ' + inv.name, text, undefined, { key: key + ':office' })
}
export async function mutateInvoice(invoice: string, raw: unknown, actor: string) {
  const v = z
    .object({
      action: z.enum(['Issue', 'Cancel', 'Credit note', 'Payment', 'Manual refund']),
      amount: cash.default(0),
      reason: z.string().trim().max(500).default(''),
      payment: id.optional(),
    })
    .parse(raw)
  return locked('invoice:' + invoice, async () => {
    const inv = await invoices.findOne({ _id: invoice, archived: false }).orFail()
    const s = await settlement(inv)
    if (
      inv.billing?.intent ||
      inv.billing?.attempt ||
      ['Cancelled', 'Disputed', 'Refunded'].includes(s.status)
    )
      fail(422, 'Invoice locked. Reconcile checkout before changes.')
    if (v.action === 'Issue') {
      if (inv.shared) fail(422, 'Already issued')
      inv.shared = true
      await inv.save()
      await sendBill(inv)
    } else if (v.action === 'Cancel') {
      if (s.paid || s.refunded) fail(422, 'Resolve payments first.')
      inv.set('fields.cancelled', true)
      await inv.save()
    } else if (v.action === 'Manual refund') {
      const pay = await payments
        .findOne({
          _id: v.payment,
          org: inv.org,
          'fields.invoice': inv.id,
          archived: false,
          'fields.provider': { $exists: false },
        })
        .orFail()
      if (!v.amount || !v.reason || v.amount > pay.fields.amount)
        fail(422, 'Check refund amount and reason.')
      pay.fields = {
        ...pay.fields,
        gross: pay.fields.gross ?? pay.fields.amount,
        amount: money(D.sub(pay.fields.amount, v.amount)),
        refund: money(D.add(pay.fields.refund || 0, v.amount)),
        reason: v.reason,
      }
      await pay.save()
    } else {
      if (!inv.shared || !v.amount || v.amount > s.balance)
        fail(422, 'Amount must be within the balance.')
      if (v.action === 'Credit note') {
        if (!v.reason) fail(422, 'Enter a credit reason.')
        inv.fields = {
          ...inv.fields,
          note: money(D.add(inv.fields.note || 0, v.amount)),
          noteReason: v.reason,
        }
        await inv.save()
      } else {
        const pay = await record(
          'Payments',
          inv.org,
          inv.name,
          { invoice: inv.id, amount: v.amount, received: today() },
          actor,
          'manual:' + inv.id + ':' + s.paid + ':' + s.refunded,
        )
        await receipt(inv, pay)
      }
    }
    await audit(actor, v.action, invoice, usd(v.amount) + ' ' + v.reason)
    return settlement(inv)
  })
}
export async function confirmMilestone(mid: string, actor: string) {
  const row = await records.Milestones.findOne({ _id: mid, archived: false }).orFail()
  const f = row.fields
  if (!f.project) fail(400, 'Missing project')
  const project = await records.Projects.findOne({
    _id: f.project,
    org: row.org,
    archived: false,
  }).orFail()
  const schedule = f.installment
  if (f.amount > 0)
    await issue(
      {
        org: row.org,
        project: f.project,
        due: add(today(), project.fields.terms ?? 0),
        type: 'Development milestone',
        items: [{ name: row.name, qty: 1, rate: schedule?.gross ?? f.amount }],
        discount: schedule?.discount || 0,
        credit: schedule?.credit || 0,
      },
      'milestone:' + mid,
      actor,
    )
  row.fields = { ...f, status: 'Complete' }
  await row.save()
  await notify(row.org, 'Milestone completion', project.name + ' · ' + row.name, 'complete:' + mid)
  await audit(actor, 'Confirmed milestone', mid)
}
export async function serviceHours(row: any) {
  const f = row.fields
  if (!f.anchor || !f.project) return f.used
  const date = today()
  if (date < f.anchor) return 0
  let months =
    (+date.slice(0, 4) - Number(f.anchor.slice(0, 4))) * 12 +
    Number(date.slice(5, 7)) -
    Number(f.anchor.slice(5, 7))
  if (add(f.anchor, 0, months) > date) months--
  const hours = await records['Time Entries'].find({
    org: row.org,
    'fields.project': f.project,
    archived: false,
    'fields.date': { $gte: add(f.anchor, 0, months), $lte: date },
  })
  return money(hours.reduce((sum, t) => sum.add(t.fields.hours), new D(0)))
}
