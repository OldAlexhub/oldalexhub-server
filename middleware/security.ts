import { randomBytes, scrypt, createHash } from 'node:crypto'
import { z } from 'zod'
import { type RequestHandler } from 'express'
import { Session, User } from '../models/index'
export const id = z.string().regex(/^[0-9a-f]{24}$/)
export const token = () => randomBytes(32).toString('hex')
export const digest = (s: string) => createHash('sha256').update(s).digest('hex')
export function fail(status: number, message: string): never {
  throw Object.assign(Error(message), { status })
}
export const origin = process.env.SITE_URL || 'http://localhost:3000'
export const production = process.env.NODE_ENV === 'production'
export const cookie = production ? '__Host-oah' : 'oah'
export const password = z.string().min(14).max(256)
export async function hashPassword(s: string, salt = token()) {
  const buf = await new Promise<Buffer>((resolve, reject) =>
    scrypt(s, salt, 64, { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024 }, (e, key) =>
      e ? reject(e) : resolve(key),
    ),
  )
  return salt + ':' + buf.toString('hex')
}
export const auth: RequestHandler = async (req, res, next) => {
  const session = await Session.findOne({
    token: digest(req.cookies[cookie] || ''),
    expires: { $gt: new Date() },
  })
  if (!session) return res.status(401).json({ error: 'Sign in required' })
  const u = await User.findOne({ _id: session.user, disabled: { $ne: true } })
  if (!u || (u.role === 'client' && !u.org))
    return res.status(401).json({ error: 'Account unavailable' })
  if (req.method !== 'GET' && req.headers['x-csrf-token'] !== session.csrf)
    return res.status(403).json({ error: 'Session check failed' })
  res.locals.user = { id: u.id, email: u.email, name: u.name, role: u.role, org: u.org }
  res.locals.session = session
  res.setHeader('Cache-Control', 'private, no-store')
  next()
}
export function allow(...roles: string[]): RequestHandler {
  return (_req, res, next) => {
    if (!roles.includes(res.locals.user.role))
      return res.status(403).json({ error: 'Access denied' })
    next()
  }
}
