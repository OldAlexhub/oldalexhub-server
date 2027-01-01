import nodemailer from 'nodemailer'
import { mkdir, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { root } from '../db/connect'
import { Notification } from '../models/index'
import { mailSettings, sendResend } from './resend'

import { origin } from '../middleware/security'
import { User, Contact } from '../models/index'
export const office = 'info@oldalexhub.com'
export const templates = [
  'Inquiry acknowledgment',
  'Internal inquiry notification',
  'Client account activation',
  'Password reset',
  'Research completion',
  'Proposal availability',
  'Proposal acceptance',
  'Project commencement',
  'Weekly project update',
  'Milestone completion',
  'New message',
  'Support acknowledgment',
  'Support resolution',
  'New document',
  'Invoice issued',
  'Payment reminder',
  'Payment processing',
  'Payment receipt',
  'Payment failure',
  'Project delivery',
  'Refinement completion',
  'Monthly service report',
]
const escape = (v: string) =>
  v
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
export function branded(title: string, text: string, action?: { label: string; url: string }) {
  return (
    '<div style="background:#f1f5f9;padding:18px;font:15px/1.6 Arial;color:#112e4c"><div style="max-width:620px;background:white;margin:auto"><div style="background:#102c4d;color:#fed99e;font:24px Georgia;padding:24px">Old Alex Hub</div><div style="padding:24px;overflow-wrap:anywhere"><h2>' +
    escape(title) +
    '</h2><div style="white-space:pre-line">' +
    escape(text).replaceAll('\n', '<br>') +
    '</div>' +
    (action
      ? '<p><a style="display:inline-block;padding:12px 18px;background:#12365e;color:white;border-radius:6px" href="' +
        escape(action.url) +
        '">' +
        escape(action.label) +
        '</a></p>'
      : '') +
    '<hr>Old Alex Hub, LLC · Orlando, Florida<br>info@oldalexhub.com</div></div></div>'
  )
}
type Options = {
  key?: string
  attachment?: Buffer
  filename?: string
  action?: { label: string; url: string }
}
export async function mail(
  to: string,
  subject: string,
  text: string,
  lead?: string,
  opts: Options = {},
) {
  const sensitive = /#(reset|activate|proposal)=|\/proposal#/.test(text + (opts.action?.url || ''))
  const payload = {
    to,
    subject: subject.replace(/[\r\n]/g, ' '),
    text: text + (opts.action ? '\n' + opts.action.label + ' ' + opts.action.url : ''),
    html: branded(subject, text, opts.action),
    reply_to: office,
    ...(opts.attachment
      ? {
          attachments: [
            {
              filename: opts.filename || 'Old-Alex-Hub.pdf',
              content: opts.attachment.toString('base64'),
            },
          ],
        }
      : {}),
  }
  const key = opts.key || randomUUID()
  const log = await Notification.findOneAndUpdate(
    { dedupe: key },
    {
      $setOnInsert: {
        to,
        subject,
        lead,
        status: 'Queued',
        attempts: 0,
        ...(sensitive ? {} : { payload }),
      },
    },
    { upsert: true, returnDocument: 'after' },
  )
  return dispatch(log.id, payload)
}
export async function dispatch(id: string, provided?: any) {
  const log = await Notification.findOneAndUpdate(
    {
      _id: id,
      $or: [
        { status: { $in: ['Queued', 'Failed'] } },
        { status: 'Sending', lockedUntil: { $lt: new Date() } },
      ],
      ...(provided ? {} : { payload: { $exists: true } }),
    },
    {
      $set: { status: 'Sending', lockedUntil: new Date(Date.now() + 60000) },
      $inc: { attempts: 1 },
    },
    { returnDocument: 'after' },
  ).select('+payload')
  if (!log) return (await Notification.findById(id))?.status
  try {
    const settings = mailSettings(process.env),
      message = log.payload || provided
    if (settings.mode === 'local') {
      if (process.env.NODE_ENV !== 'test') {
        const box = root + '.local/mail'
        await mkdir(box, { recursive: true })
        const info = await nodemailer
          .createTransport({ streamTransport: true, buffer: true })
          .sendMail({
            ...message,
            attachments: message.attachments?.map((x: any) => ({ ...x, encoding: 'base64' })),
            from: settings.from,
            disableFileAccess: true,
            disableUrlAccess: true,
          })
        await writeFile(box + '/' + log.id + '.eml', info.message, { mode: 0o600 })
      }
      log.status = 'Local'
    } else {
      log.providerId = await sendResend(settings, message, log.id)
      log.status = 'Accepted'
    }
    log.payload = undefined
  } catch {
    log.status = 'Failed'
  }
  await log.save()
  return log.status
}
export async function notify(
  org: string,
  subject: string,
  text: string,
  key: string,
  opts: Options = {},
) {
  const user = await User.findOne({ org, role: 'client', disabled: { $ne: true } })
  if (!user && (await User.exists({ org, role: 'client' }))) return
  const email = user?.email || (await Contact.findOne({ org }))?.email
  if (email)
    return mail(email, subject, text, undefined, {
      action: { label: 'Go to portal', url: origin + '/portal' },
      ...opts,
      key,
    })
}
const examples = [
  'Hi Taylor,\n\nThank you for reaching out to Old Alex Hub. Your inquiry has been successfully submitted to our team.\nReference OAH-EXAMPLE\n\nWe will review your requirements and follow up.',
  'Sample Company · OAH-EXAMPLE\nOur team needs to schedule jobs across two locations.\nA copy of the shared estimate is attached.',
  'Hi Taylor,\n\nWelcome to Old Alex Hub! Use the secure button below within 24 hours to create your password and access your account.\n\nMohamed Gad, MSDS\nFounder',
  'Use the private link to choose a new password. It expires in 30 minutes.',
  'Scheduling · Research is complete. Review the shared findings in Documents.',
  'Review your private proposal before the expiration date.',
  'Thank you for accepting your proposal. We will confirm the project start together.',
  'Scheduling · Agreed start January 1 · Target release January 30',
  'Scheduling · The prototype is ready for review.',
  'Scheduling · Design and prototype approval',
  'We have shared the updated design. Please review the latest message.',
  'We received your request. This automated acknowledgment is separate from a human response. No work has been billed.',
  'Your reported issue has been resolved. See the conversation for details.',
  'A new document is ready in your portal.',
  'OAH-EXAMPLE · Scheduling\nAmount due $350.00\nDue January 15',
  'OAH-EXAMPLE · Scheduling\nAmount due $350.00\nDue January 15',
  'OAH-EXAMPLE is awaiting bank confirmation.',
  'OAH-EXAMPLE · $350.00 received on January 14',
  'OAH-EXAMPLE · Payment was unsuccessful. Review your outstanding balance and retry in the client portal.',
  'Scheduling · Production acceptance recorded. Your warranty date is available in the portal.',
  'Scheduling · Scheduled refinement period ends today. Confirm outstanding actions.',
  'Scheduling · December service report attached.',
]
export function previewEmail(name: string, i: number) {
  const label =
    (
      {
        1: 'Open dashboard',
        2: 'Activate My Account',
        3: 'Reset password',
        5: 'Review proposal',
        14: 'Pay Invoice',
        15: 'Pay Invoice',
      } as Record<number, string>
    )[i] || 'Go to portal'
  return { name, html: branded(name, examples[i], { label, url: '#' }) }
}
