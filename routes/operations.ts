import { Router } from 'express'
import * as controller from '../controllers/operations'
import { allow } from '../middleware/security'
export const operations = Router()
operations.use(allow('admin', 'staff'))
operations.get('/records/:type', controller.listRecords)
operations.post('/records/:type', controller.saveRecord)
operations.post('/records/:type/:id/archive', allow('admin'), controller.archiveRecord)
operations.get('/metrics', controller.metrics)
