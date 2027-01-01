import { financial, commercial } from './routes/commercial'
import { webhook } from './services/stripe'
import express, { type ErrorRequestHandler } from 'express'
import mongoose from 'mongoose'
import { z } from 'zod'
import cors from 'cors'
import helmet from 'helmet'
import cookieParser from 'cookie-parser'
import { rateLimit } from 'express-rate-limit'
import { report } from './services/pdf'
import { assumptions } from './shared/comparison'
import { security } from './routes/auth'
import { auth, origin } from './middleware/security'
import { content, editorial } from './routes/content'
import { portal } from './routes/portal'
import { operations } from './routes/operations'
import { pricing, publicProposal } from './routes/pricing'
import { publicPricing } from './routes/publicPricing'
import { crm, intakeRouter } from './routes/crm'
export const app = express()
app.disable('x-powered-by')
if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1)
app.post('/api/stripe/webhook', express.raw({ type: 'application/json', limit: '1mb' }), webhook)
app.use(
  helmet(),
  cors({ origin, credentials: true }),
  cookieParser(),
  rateLimit({ windowMs: 60000, limit: 180 }),
  express.json({ limit: '128kb' }),
)
app.use((req, res, next) => {
  if (
    !['GET', 'HEAD', 'OPTIONS'].includes(req.method) &&
    ((req.headers.origin && req.headers.origin !== origin) ||
      (!req.is('application/json') && !req.is('application/pdf')))
  )
    return res.status(403).json({ error: 'Invalid origin or media type' })
  next()
})
app.get('/api/health', (_req, res) => res.json({ database: mongoose.connection.readyState === 1 }))
app.post('/api/comparison.pdf', rateLimit({ windowMs: 60000, limit: 15 }), async (req, res) =>
  res.type('pdf').send(await report(assumptions.parse(req.body))),
)
app.use('/api/public', financial)
app.use('/api/public/pricing', publicPricing)
app.use('/api/intake', intakeRouter)
app.use('/api/auth', security)
app.use('/api/proposal', publicProposal)
app.use('/api/content', content)
app.use('/api', auth)
app.use('/api/admin/content', editorial)
app.get('/api/me', (_req, res) => res.json({ ...res.locals.user, csrf: res.locals.session.csrf }))
app.use('/api', commercial)
app.use('/api', portal)
app.use('/api/admin', crm, operations, pricing)
app.use((_req, res) => res.status(404).json({ error: 'Not found' }))
const errors: ErrorRequestHandler = (err, req, res, _next) => {
  if (req.path.startsWith('/api/public/pricing') && err.status === 503)
    return res.status(503).json({ error: 'Pricing is awaiting commercial approval.' })
  if (
    err.status === 409 &&
    (req.path.startsWith('/api/public/pricing') || req.path === '/api/intake/inquiry')
  )
    return res
      .status(409)
      .json({ error: 'Pricing changed. Refresh the pricing page to use the latest prices.' })
  const status =
    err instanceof z.ZodError
      ? 400
      : err.code === 11000
        ? 409
        : err.name === 'DocumentNotFoundError'
          ? 404
          : err.status || 500
  res.status(status).json({
    error:
      err instanceof z.ZodError
        ? 'Check ' + err.issues[0].path.join(' ') + '. ' + err.issues[0].message
        : status === 409
          ? 'Already recorded'
          : status === 404
            ? 'Record not found'
            : status >= 500
              ? 'Unable to complete request'
              : err.type
                ? 'Invalid request'
                : err.message,
  })
}
app.use(errors)
