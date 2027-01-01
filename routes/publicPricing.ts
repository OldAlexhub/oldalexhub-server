import { Router, type Request } from 'express'
import { rateLimit } from 'express-rate-limit'
import { current } from '../models/index'
import { fail, origin } from '../middleware/security'
import { prepare, readiness, upgrade } from '../services/pricingPolicy'
import { calculate, catalog, scaleNames } from '../services/publicPricing'
import { pricingPdf } from '../services/pricingReport'

export async function available(req: Request) {
  const active = await current()
  const preview = !active.policy.offer
  const loopback = ['127.0.0.1', 'localhost', '[::1]', '::1']
  const local =
    process.env.NODE_ENV !== 'production' &&
    loopback.includes(new URL(origin).hostname) &&
    loopback.includes(process.env.BIND_ADDRESS || '127.0.0.1') &&
    ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '') &&
    loopback.includes(req.hostname) &&
    !req.headers['x-forwarded-for'] &&
    !req.headers.forwarded
  if (preview && !local) fail(503, 'Pricing is awaiting commercial approval.')
  const p = preview ? upgrade(active.policy) : prepare(active.policy)
  if (!preview && readiness(p).length) fail(503, 'Pricing is under review.')
  return { p, version: active.version as number, preview }
}
export const publicPricing = Router()
publicPricing.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store')
  next()
})
publicPricing.get('/', async (req, res) => {
  const { p, version, preview } = await available(req)
  res.json({ ...catalog(p, version, preview), scaleNames })
})
publicPricing.post('/estimate', rateLimit({ limit: 100, windowMs: 60000 }), async (req, res) => {
  const { p, version, preview } = await available(req)
  res.json(calculate(p, version, req.body, preview))
})
publicPricing.post('/pdf', rateLimit({ limit: 10, windowMs: 60000 }), async (req, res) => {
  const { p, version, preview } = await available(req)
  const r = calculate(p, version, req.body, preview)
  res.attachment(r.reference + '.pdf').send(await pricingPdf(p, r))
})
export async function inquiryPricing(req: Request) {
  if (req.body.pricing === undefined) return undefined
  if (req.body.sharePricing !== true) fail(400, 'Confirm sharing this estimate.')
  const { p, version, preview } = await available(req)
  const r = calculate(p, version, req.body.pricing, preview)
  return { snapshot: r, attachment: await pricingPdf(p, r) }
}
