import { Router } from 'express'
import * as controller from '../controllers/crm'
import { rateLimit } from 'express-rate-limit'
import { allow } from '../middleware/security'
export const intakeRouter = Router()
intakeRouter.post('/', rateLimit({ limit: 8, windowMs: 900000 }), controller.submitDiscovery)
export const crm = Router()
crm.use(allow('admin', 'staff'))
crm.get('/overview', controller.overview)
crm.post('/organizations', controller.createOrganization)
crm.post('/contacts', controller.saveContact)
crm.patch('/contacts/:id', controller.saveContact)
crm.post('/leads', controller.createLead)
crm.get('/leads/:id', controller.leadDetails)
crm.patch('/leads/:id', controller.updateLead)
crm.post('/users', allow('admin'), controller.createUser)
crm.post('/users/:id/revoke', allow('admin'), controller.revokeUser)
crm.get('/roles', allow('admin'), controller.listRoles)
crm.get('/audit', allow('admin'), controller.listAudit)
