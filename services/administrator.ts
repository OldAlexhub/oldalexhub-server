import { timingSafeEqual } from 'node:crypto'
import { User, Session, audit } from '../models/index'
import { hashPassword, password } from '../middleware/security'

// Sync one dedicated administrator. Never elevate or change an existing email account.
export async function syncAdministrator(env: Record<string, string | undefined>) {
  const username = env.ADMIN_USERNAME?.trim().toLowerCase()
  const secret = env.ADMIN_PASSWORD
  const user = await User.findOne({ environmentAdmin: true })
  if (!username && !secret) {
    if (user?.password) {
      await User.updateOne({ _id: user.id }, { $unset: { password: 1, username: 1 } })
      await Session.deleteMany({ user: user.id })
      await audit('system', 'Removed environment credentials', user.id)
    }
    return
  }
  if (!username || !secret || username.length > 254 || secret.length > 256) {
    throw Error('Configure both ADMIN_USERNAME and ADMIN_PASSWORD in the server environment')
  }
  if (env.NODE_ENV === 'production' && !password.safeParse(secret).success)
    throw Error('Production ADMIN_PASSWORD must have at least 14 characters')
  if (await User.exists({ email: username }))
    throw Error('ADMIN_USERNAME conflicts with an existing email account')
  if (user?.password && user.username === username) {
    const candidate = await hashPassword(secret, user.password.split(':')[0])
    if (timingSafeEqual(Buffer.from(candidate), Buffer.from(user.password))) return
  }
  const account =
    user ||
    new User({
      role: 'admin',
      environmentAdmin: true,
      name: 'Administrator',
      createdBy: 'system',
    })
  account.username = username
  account.password = await hashPassword(secret)
  await account.save()
  await Session.deleteMany({ user: account.id })
  await audit('system', 'Configured environment administrator', account.id)
}
