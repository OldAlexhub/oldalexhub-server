import { connect } from './db/connect'
import { initialize } from './models/index'
import { app } from './app'
import { mailSettings } from './services/resend'
import { syncAdministrator } from './services/administrator'
if (
  process.env.NODE_ENV === 'production' &&
  (!process.env.SITE_URL?.startsWith('https://') || !process.env.MONGODB_URI)
)
  throw Error('Configure HTTPS and MongoDB first')
mailSettings(process.env)
await connect()
await initialize()
await syncAdministrator(process.env)
app.listen(Number(process.env.PORT || 4000), process.env.BIND_ADDRESS || '127.0.0.1', () =>
  console.log('API ready'),
)
