import nodemailer from 'nodemailer'
import { mkdir, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { root } from '../db/connect'
import { Notification } from '../models/index'
import { mailSettings, sendResend } from './resend'
export async function mail(to: string, subject: string, text: string, lead?: string) {
  const settings = mailSettings(process.env)
  const log = await Notification.create({ to, subject, lead, status: 'Queued' })
  try {
    const message = { to, subject, text }
    if (settings.mode === 'local') {
      if (process.env.NODE_ENV !== 'test') {
        const box = root + '.local/mail'
        await mkdir(box, { recursive: true })
        const info = await nodemailer
          .createTransport({ streamTransport: true, buffer: true })
          .sendMail({
            ...message,
            from: settings.from,
            disableFileAccess: true,
            disableUrlAccess: true,
          })
        await writeFile(box + '/' + randomUUID() + '.eml', info.message, { mode: 0o600 })
      }
    } else {
      log.providerId = await sendResend(settings, message, log.id)
    }
    log.status = settings.mode === 'local' ? 'Local' : 'Sent'
  } catch {
    log.status = 'Failed'
  }
  await log.save()
  return log.status
}
