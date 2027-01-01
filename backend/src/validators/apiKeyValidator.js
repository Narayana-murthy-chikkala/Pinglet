const { z } = require('zod')
const { applicationId, positiveInteger } = require('./applicationValidator')

const createApiKey = z.strictObject({
  name: z.string().trim().min(1).max(120)
    .refine((name) => !name.includes('\0'), 'Name must not contain null characters.'),
  expiresAt: z.iso.datetime({ offset: true })
    .transform((value) => new Date(value))
    .refine((value) => Number.isFinite(value.getTime()), 'Expiration must be a valid timestamp.')
    .optional(),
})

const apiKeyId = applicationId.extend({ keyId: z.uuid('API key ID must be a valid UUID.') })

const listApiKeys = z.strictObject({
  page: positiveInteger(1_000_000, 1),
  limit: positiveInteger(100, 20),
  search: z.string().trim().max(120)
    .refine((search) => !search.includes('\0'), 'Search must not contain null characters.')
    .optional(),
  status: z.enum(['ACTIVE', 'EXPIRED', 'REVOKED']).optional(),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
})

module.exports = { apiKeyId, createApiKey, listApiKeys }
