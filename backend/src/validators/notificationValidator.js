const { z } = require('zod')
const { NotificationChannel, NotificationPriority, NotificationStatus } = require('@prisma/client')
const { positiveInteger } = require('./applicationValidator')

function object(shape) {
  return z.strictObject(shape, {
    error: (issue) => issue.code === 'unrecognized_keys' ? 'Unexpected fields.' : undefined,
  })
}
function text(max) {
  return z.string().min(1).max(max).refine(
    (value) => value.trim().length > 0 && value.isWellFormed() && !value.includes('\0'),
    'Provide non-empty, valid Unicode text.',
  )
}

const title = (max) => text(max).refine((value) => !/[\x00-\x1f\x7f]/u.test(value), 'Use a single line of text.')
const identifier = (max) => text(max).refine((value) => !/[\s\x00-\x1f\x7f]/u.test(value), 'Invalid identifier.')
const timestamp = z.iso.datetime({ offset: true }).transform((value) => new Date(value))
  .pipe(z.date()).transform((value) => value.toISOString())
const delivery = z.discriminatedUnion('channel', [
  object({
    channel: z.literal('EMAIL'), recipient: object({ email: z.string().trim().max(320).pipe(z.email()) }),
    content: object({ subject: title(200), text: text(8000) }),
  }),
  object({
    channel: z.literal('SMS'), recipient: object({ phoneNumber: z.string().regex(/^\+[1-9]\d{1,14}$/) }),
    content: object({ text: text(480) }),
  }),
  object({
    channel: z.literal('PUSH'), recipient: object({ deviceToken: identifier(2048) }),
    content: object({ title: title(120), body: text(1000) }),
  }),
  object({
    channel: z.literal('IN_APP'), recipient: object({ userId: identifier(128) }),
    content: object({ title: title(120), body: text(2000) }),
  }),
])

const submit = object({
  priority: z.enum(NotificationPriority).default('NORMAL'),
  scheduledAt: timestamp.optional(),
  metadata: object({ referenceId: identifier(128).optional(), category: identifier(64).optional() }).optional(),
  deliveries: z.array(delivery).min(1).max(4).refine(
    (items) => new Set(items.map((item) => item.channel)).size === items.length,
    'Include each channel only once.',
  ),
})
const headers = z.object({ 'idempotency-key': z.string().min(1).max(128).regex(/^[A-Za-z0-9._-]+$/) })
const params = object({ id: z.uuid() })
const history = object({
  limit: positiveInteger(100, 20),
  cursor: z.string().min(1).max(512).regex(/^[A-Za-z0-9_-]+$/).optional(),
  status: z.enum(NotificationStatus).optional(),
  priority: z.enum(NotificationPriority).optional(),
  channel: z.enum(NotificationChannel).optional(),
  from: timestamp.optional(),
  to: timestamp.optional(),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
}).refine(({ from, to }) => !from || !to || from <= to, { message: 'from must precede or equal to.', path: ['from'] })

module.exports = { submit, headers, params, history, emptyBody: object({}).optional() }
