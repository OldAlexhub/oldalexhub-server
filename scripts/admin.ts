import { connect } from '../db/connect'
import { initialize, User, audit } from '../models/index'
import { password, hashPassword } from '../middleware/security'
import { Secret } from 'otpauth'
import { z } from 'zod'
import mongoose from 'mongoose'
const email = z.email().toLowerCase().parse(process.argv[2])
if (!process.stdin.isTTY) throw Error('Use an interactive terminal')
process.stdout.write('New administrator password (14+ characters, hidden) ')
process.stdin.setRawMode(true)
process.stdin.setEncoding('utf8')
let secret = ''
await new Promise<void>((resolve) => {
  process.stdin.on('data', (data) => {
    for (const c of String(data)) {
      if (c === '\u0003') process.exit(1)
      if (c === '\r' || c === '\n') {
        process.stdin.setRawMode(false)
        process.stdin.pause()
        resolve()
        return
      }
      secret = c === '\b' || c === '\u007f' ? secret.slice(0, -1) : secret + c
    }
  })
})
const hash = await hashPassword(password.parse(secret))
await connect()
try {
  await initialize()
  const mfa = process.argv.includes('--mfa') ? new Secret().base32 : undefined
  const user = await User.create({
    name: 'Administrator',
    email,
    password: hash,
    role: 'admin',
    mfa,
    createdBy: 'cli',
  })
  await audit('cli', 'Initial administrator', user.id)
  console.log('\nAccount created.')
  if (mfa) console.log('Save this TOTP secret in your authenticator now', mfa)
} finally {
  await mongoose.disconnect()
}
