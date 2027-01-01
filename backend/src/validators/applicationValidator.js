const { z } = require('zod')
const { ApplicationEnvironment } = require('@prisma/client')

function withoutNullCharacters(value) {
  return !value.includes('\0')
}

const name = z.string().trim().min(1).max(120)
  .refine(withoutNullCharacters, 'Name must not contain null characters.')
const description = z.string().max(2000)
  .refine(withoutNullCharacters, 'Description must not contain null characters.')
  .nullable().optional()
const environment = z.enum(ApplicationEnvironment)

const createApplication = z.strictObject({ name, description, environment })
const updateApplication = createApplication.partial()
  .refine((data) => Object.keys(data).length > 0, 'Provide at least one application field to update.')
const applicationStatus = z.strictObject({ isActive: z.boolean() })
const applicationId = z.object({ id: z.uuid('Application ID must be a valid UUID.') })

function positiveInteger(maximum, fallback) {
  return z.string().regex(/^[0-9]+$/).transform(Number)
    .pipe(z.number().int().min(1).max(maximum)).optional()
    .transform((value) => value ?? fallback)
}

const listApplications = z.strictObject({
  page: positiveInteger(1_000_000, 1),
  limit: positiveInteger(100, 20),
  search: z.string().trim().max(120)
    .refine(withoutNullCharacters, 'Search must not contain null characters.').optional(),
  environment: environment.optional(),
  isActive: z.enum(['true', 'false']).transform((value) => value === 'true').optional(),
  sortBy: z.enum(['name', 'createdAt']).default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
})

module.exports = { applicationId, applicationStatus, createApplication, listApplications, positiveInteger, updateApplication }
