import { z } from 'zod'

type Environment = Record<string, string | undefined>

export function mailSettings(env: Environment) {
  const mode = env.MAIL_MODE || 'local'
  const from = env.RESEND_EMAIL_FROM?.trim()
  if (env.NODE_ENV === 'test' || mode === 'local')
    return { mode: 'local', from: from || 'office@oah.test' } as const
  if (mode !== 'resend') throw Error('MAIL_MODE must be local or resend')

  const url = env.RESEND_API_URL?.trim() || 'https://api.resend.com'
  if (!/^https:\/\/api\.resend\.com(\/emails)?\/?$/.test(url)) {
    throw Error('RESEND_API_URL must be the HTTPS Resend API origin or its /emails endpoint')
  }
  const key = env.RESEND_API_KEY?.trim()
  if (!key || /\s/.test(key)) throw Error('Configure RESEND_API_KEY')
  const address = from?.match(/^[^<>\r\n]*<([^<>]+)>$/)?.[1] ?? from
  if (!from || !z.email().safeParse(address).success) throw Error('Configure RESEND_EMAIL_FROM')
  if (!z.email().safeParse(env.INTERNAL_EMAIL).success)
    throw Error('Configure INTERNAL_EMAIL for staff notifications')
  return { mode: 'resend', from, key, endpoint: new URL('/emails', url).href } as const
}

type ResendSettings = Extract<ReturnType<typeof mailSettings>, { mode: 'resend' }>

export async function sendResend(
  settings: ResendSettings,
  message: { to: string; subject: string; text: string },
  notificationId: string,
  request: typeof fetch = fetch,
) {
  const response = await request(settings.endpoint, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
    headers: {
      Authorization: 'Bearer ' + settings.key,
      'Content-Type': 'application/json',
      'Idempotency-Key': 'oah/' + notificationId,
    },
    body: JSON.stringify({ from: settings.from, ...message, to: [message.to] }),
  })
  if (!response.ok) throw Error('Resend rejected the message (HTTP ' + response.status + ')')
  const result = z.object({ id: z.string().min(1) }).safeParse(await response.json())
  if (!result.success) throw Error('Missing Resend message ID')
  return result.data.id
}
