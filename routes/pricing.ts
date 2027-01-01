import { Router } from 'express'
import * as controller from '../controllers/pricing'
import { allow } from '../middleware/security'
export const pricing = Router()
pricing.use(allow('admin'))
pricing.get('/pricing', controller.pricingWorkspace)
pricing.post('/policy/preview',controller.previewPolicy)
pricing.post('/policy', controller.createPolicy)
pricing.post('/policy/:id/publish', controller.publishPolicy)
pricing.get('/discovery/:org', controller.getDiscovery)
pricing.post('/research', controller.createResearch)
pricing.patch('/research/:id', controller.updateResearch)
pricing.post('/estimate', controller.estimate)
pricing.post('/proposals', controller.draftProposal)
pricing.get('/proposals/:id/history', controller.proposalHistory)
pricing.get('/proposals/:id/pdf', controller.downloadProposal)
pricing.post('/proposals/:id/status', controller.changeProposalStatus)
export const publicProposal = Router()
publicProposal.post('/', controller.reviewProposal)
