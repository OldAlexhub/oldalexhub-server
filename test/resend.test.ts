import { expect, it, vi } from 'vitest'
import { mailSettings, sendResend } from '../services/resend'

const env = {
  MAIL_MODE: 'resend',
  RESEND_API_KEY: 'unit-test-placeholder',
  RESEND_EMAIL_FROM: 'Old Alex Hub <mail@example.test>',
  INTERNAL_EMAIL: 'staff@example.test',
}
const message = { to: 'client@example.test', subject: 'Discovery', text: 'Received.' }

it('keeps the local mailbox as the default and never dispatches test mail', () => {
  expect(mailSettings({}).mode).toBe('local')
  expect(mailSettings({ ...env, NODE_ENV: 'test' }).mode).toBe('local')
})

it('validates delivery settings before an API key could leave the server', () => {
  expect(() => mailSettings({ ...env, RESEND_API_URL: 'https://example.test/emails' })).toThrow(
    'RESEND_API_URL',
  )
  for (const name of ['RESEND_API_KEY', 'RESEND_EMAIL_FROM', 'INTERNAL_EMAIL']) {
    expect(() => mailSettings({ ...env, [name]: '' })).toThrow(name)
  }
})

it('posts a plain-text email to the Resend API with the notification ID', async () => {
  for (const suffix of ['', '/', '/emails', '/emails/']) {
    const settings = mailSettings({ ...env, RESEND_API_URL: 'https://api.resend.com' + suffix })
    if (settings.mode !== 'resend') throw Error('Wrong mail mode')
    const transport = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ id: 'message-id' }))
    await expect(sendResend(settings, message, '123', transport)).resolves.toBe('message-id')
    const [url, options] = transport.mock.calls[0]
    expect(url).toBe('https://api.resend.com/emails')
    expect(options).toMatchObject({
      method: 'POST',
      redirect: 'error',
      headers: {
        Authorization: 'Bearer ' + env.RESEND_API_KEY,
        'Idempotency-Key': 'oah/123',
        'Content-Type': 'application/json',
      },
    })
    expect(JSON.parse(String(options?.body))).toEqual({
      ...message,
      from: env.RESEND_EMAIL_FROM,
      to: [message.to],
    })
  }
})

it('rejects failed and incomplete responses without reflecting provider data', async () => {
  const settings = mailSettings(env)
  if (settings.mode !== 'resend') throw Error('Wrong mail mode')
  const rejected = async () => Response.json({ message: 'private detail' }, { status: 403 })
  await expect(sendResend(settings, message, '123', rejected)).rejects.toThrow(
    /^Resend rejected the message \(HTTP 403\)$/,
  )
  await expect(sendResend(settings, message, '123', async () => Response.json({}))).rejects.toThrow(
    'Missing Resend message ID',
  )
})
