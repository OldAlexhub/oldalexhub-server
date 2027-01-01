import { Router } from 'express'
import * as controller from '../controllers/content'
import { allow } from '../middleware/security'
export const content = Router()
content.get('/', controller.publishedContent)
export const editorial = Router()
editorial.use(allow('admin'))
editorial.get('/:type', controller.listContent)
editorial.post('/:type', controller.editContent)
