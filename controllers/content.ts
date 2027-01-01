import type { RequestHandler } from 'express'
import { models } from '../models/content'
import { z } from 'zod'
import { audit } from '../models/index'
import { fail } from '../middleware/security'
const collections = z.enum(['insights', 'case-studies', 'pages', 'settings'])
const copy = z.string().trim().min(1).max(5000)
const post = z.object({ title: copy, summary: copy, body: copy })
const settings = z.object(
  Object.fromEntries(
    [
      'solutions',
      'work',
      'industries',
      'process',
      'ownership',
      'pricing',
      'insights',
      'about',
      'footer',
      'email',
      'phone',
    ].map((k) => [k, z.string().trim().max(180).optional()]),
  ),
)
export const publishedContent: RequestHandler = async (_req, res) => {
  const result: Record<string, unknown> = {}
  for (const [k, m] of Object.entries(models)) {
    const rows = await m
      .find({ published: { $exists: true } })
      .select('slug published')
      .sort({ updatedAt: -1 })
      .limit(500)
    result[k] = Object.fromEntries(rows.map((r) => [r.slug, r.published]))
  }
  res.json(result)
}
export const listContent: RequestHandler = async (req, res) =>
  res.json(
    await models[collections.parse(req.params.type)].find().sort({ updatedAt: -1 }).limit(500),
  )
export const editContent: RequestHandler = async (req, res) => {
  const type = collections.parse(req.params.type)
  const slug = z
    .string()
    .max(120)
    .regex(/^[a-z0-9-]+(?:\/[a-z0-9-]+)?$/)
    .parse(req.body.slug)
  const action = z.enum(['Draft', 'Publish', 'Withdraw']).parse(req.body.action)
  const draft =
    type === 'settings'
      ? settings.parse(req.body.draft)
      : type === 'pages'
        ? z
            .object({
              lines: z
                .array(copy)
                .min(3)
                .max(51)
                .refine((a) => a.length % 2 === 1),
            })
            .parse(req.body.draft)
        : post.parse(req.body.draft)
  const reviewed = req.body.reviewed === true
  if (
    action === 'Publish' &&
    (type === 'case-studies' ||
      ['ownership', 'terms', 'privacy', 'process', 'pricing'].includes(slug)) &&
    !reviewed
  )
    fail(422, 'Confirm content review first')
  const by = res.locals.user.id
  const doc = await models[type].findOneAndUpdate(
    { slug },
    {
      $set: {
        draft,
        reviewed,
        updatedBy: by,
        ...(action === 'Publish' ? { published: draft } : {}),
      },
      $setOnInsert: { createdBy: by },
      ...(action === 'Withdraw' ? { $unset: { published: 1 } } : {}),
    },
    { upsert: true, returnDocument: 'after' },
  )
  await audit(by, action + ' ' + type, doc.id, slug)
  res.json(doc)
}
