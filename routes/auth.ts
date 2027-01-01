import { Router } from 'express'
import * as controller from '../controllers/auth'
import { rateLimit } from 'express-rate-limit'
import { auth } from '../middleware/security'
export const security = Router()
security.use(
  rateLimit({ windowMs: 900000, limit: 20, standardHeaders: true, legacyHeaders: false }),
)
security.post('/login', controller.login)
security.post('/forgot', controller.forgotPassword)
security.post('/reset', controller.resetPassword)
security.post('/logout', auth, controller.logout)
