import { Router } from 'express'
import * as controller from '../controllers/crm'
import { rateLimit } from 'express-rate-limit'
import { allow } from '../middleware/security'
export const intakeRouter = Router()
const intakeLimit = () => rateLimit({ limit: 8, windowMs: 900000 })
intakeRouter.post('/inquiry', intakeLimit(), controller.submitInquiry)
intakeRouter.post('/', intakeLimit(), controller.submitDiscovery)
export const crm = Router()
crm.use(allow('admin', 'staff'))
crm.get('/overview', controller.overview)
crm.post('/organizations', controller.createOrganization)
crm.post('/contacts', controller.saveContact)
crm.patch('/contacts/:id', controller.saveContact)
crm.post('/leads', controller.createLead)
crm.post('/leads/:id/discovery', controller.inviteDiscovery)
crm.get('/leads/:id', controller.leadDetails)
crm.patch('/leads/:id', controller.updateLead)
crm.post('/users', allow('admin'), controller.createUser)
crm.post('/users/:id/revoke', allow('admin'), controller.revokeUser)
crm.get('/roles', allow('admin'), controller.listRoles)
crm.get('/audit', allow('admin'), controller.listAudit)
