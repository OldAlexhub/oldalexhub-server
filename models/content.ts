import { model } from './base'
const fields = {
  slug: { type: String, unique: true },
  draft: Object,
  published: Object,
  reviewed: Boolean,
}
export const models = {
  insights: model('Insights', fields),
  'case-studies': model('CaseStudies', fields),
  pages: model('WebsiteContent', fields),
  settings: model('SystemSettings', fields),
}
