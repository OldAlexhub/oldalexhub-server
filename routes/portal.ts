import { Router, raw } from 'express'
import * as controller from '../controllers/portal'
import { allow } from '../middleware/security'
export const portal = Router()
portal.get('/files/:id', controller.downloadFile)
portal.get('/admin/files', allow('staff', 'admin'), controller.listFiles)
portal.post(
  '/admin/files',
  allow('staff', 'admin'),
  raw({ type: 'application/pdf', limit: '5mb' }),
  controller.uploadFile,
)
portal.post('/admin/files/:id', allow('admin'), controller.shareFile)
portal.use('/portal', allow('client'))
portal.get('/portal', controller.organizationPortal)
portal.get('/portal/proposals/:id/pdf', controller.downloadProposal)
portal.post('/portal/proposals/:id', controller.respondToProposal)
portal.post('/portal/tickets', controller.createTicket)
