import type { RequestHandler } from 'express'
import { TOTP, Secret } from 'otpauth'
import { timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { Session, User, audit } from '../models/index'
import { mail } from '../services/mail'
import {
  token,
  digest,
  hashPassword,
  origin,
  production,
  cookie,
  password,
  fail,
} from '../middleware/security'
export const login: RequestHandler = async (req, res) => {
  const { email, username, secret, code } = z
    .object({
      email: z.email().toLowerCase().optional(),
      username: z.string().trim().min(1).max(254).toLowerCase().optional(),
      secret: z.string().max(256),
      code: z.string().max(8).optional(),
    })
    .refine(
      (input) => Boolean(input.username) !== Boolean(input.email),
      'Provide one login identifier',
    )
    .parse(req.body)
  const identity = username
    ? { $or: [{ environmentAdmin: true, role: 'admin', username }, { email: username }] }
    : { email }
  const user = await User.findOne({ ...identity, disabled: { $ne: true } })
  const actual = await hashPassword(secret, user?.password?.split(':')[0])
  if (!user?.password || !timingSafeEqual(Buffer.from(actual), Buffer.from(user.password))) {
    await audit(user?.id || 'unknown', 'Login failed', 'authentication')
    fail(401, 'Invalid username or password')
  }
  if (user.mfa && !code) {
    res.json({ challenge: true })
    return
  }
  if (
    user.mfa &&
    new TOTP({ secret: Secret.fromBase32(user.mfa) }).validate({
      token: code!,
      window: 1,
    }) === null
  ) {
    await audit(user?.id || 'unknown', 'Login failed', 'authentication')
    fail(401, 'Invalid verification code')
  }
  if (req.cookies[cookie]) await Session.deleteOne({ token: digest(req.cookies[cookie]) })
  const value = token(),
    maxAge = 8 * 3600000
  const session = await Session.create({
    user: user.id,
    token: digest(value),
    expires: new Date(Date.now() + maxAge),
    csrf: token(),
  })
  await audit(user.id, 'Sign in', session.id)
  res
    .cookie(cookie, value, {
      sameSite: 'lax',
      httpOnly: true,
      secure: production,
      path: '/',
      maxAge,
    })
    .json({ ok: true })
}
export const forgotPassword: RequestHandler = async (req, res) => {
  const email = z.email().toLowerCase().parse(req.body.email)
  const key = token()
  const u = await User.findOneAndUpdate(
    { email, disabled: { $ne: true } },
    { reset: digest(key), resetUntil: new Date(Date.now() + 1800000) },
  )
  if (u)
    void mail(
      email,
      'Old Alex Hub account access',
      'Choose a password within 30 minutes at ' +
        origin +
        '/' +
        (u.role === 'client' ? 'portal' : 'admin') +
        '#reset=' +
        key,
    ).catch(() => {})
  res.json({ ok: true })
}
export const resetPassword: RequestHandler = async (req, res) => {
  const secret = password.parse(req.body.secret)
  const reset = digest(z.string().length(64).parse(req.body.key))
  const u = await User.findOneAndUpdate(
    { reset, resetUntil: { $gt: new Date() } },
    { $unset: { reset: 1, resetUntil: 1 }, password: await hashPassword(secret) },
  )
  if (!u) fail(400, 'Invalid or expired reset link')
  await Session.deleteMany({ user: u.id })
  await audit(u.id, 'Reset password', u.id)
  res.json({ ok: true })
}
export const logout: RequestHandler = async (_req, res) => {
  await audit(res.locals.user.id, 'Signed out', res.locals.session.id)
  await res.locals.session.deleteOne()
  res.clearCookie(cookie, { path: '/', secure: production })
  res.json({ ok: true })
}
