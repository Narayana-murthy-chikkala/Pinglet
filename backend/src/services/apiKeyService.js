const { prisma } = require('../config/database')
const { applicationNotFound } = require('./applicationService')
const { generateApiKey } = require('../utils/apiKey')

const apiKeyFields = {
  id: true,
  applicationId: true,
  name: true,
  keyPrefix: true,
  expiresAt: true,
  lastUsedAt: true,
  revokedAt: true,
  createdAt: true,
}

function serializeApiKey({ keyPrefix, ...apiKey }, now) {
  let status = 'ACTIVE'
  if (apiKey.revokedAt) status = 'REVOKED'
  else if (apiKey.expiresAt && apiKey.expiresAt <= now) status = 'EXPIRED'
  return { ...apiKey, maskedKey: keyPrefix + '…', status }
}

function apiKeyNotFound() {
  return Object.assign(new Error('API key not found.'), {
    status: 404,
    code: 'API_KEY_NOT_FOUND',
  })
}

async function createApiKey(userId, applicationId, { name, expiresAt }) {
  try {
    return await prisma.$transaction(async (transaction) => {
      const [application] = await transaction.$queryRaw`
        SELECT environment::text, is_active AS "isActive" FROM applications
        WHERE id = ${applicationId}::uuid AND user_id = ${userId}::uuid
        FOR UPDATE
      `
      if (!application) throw applicationNotFound()
      if (!application.isActive) {
        throw Object.assign(new Error('Activate the application before creating an API key.'), {
          status: 409,
          code: 'APPLICATION_INACTIVE',
        })
      }
      if (expiresAt && expiresAt.getTime() <= Date.now()) {
        throw Object.assign(new Error('API key expiration must be in the future.'), {
          status: 400,
          code: 'API_KEY_EXPIRATION_IN_PAST',
        })
      }

      const { key, keyPrefix, keyHash } = generateApiKey(application.environment)
      const apiKey = await transaction.apiKey.create({
        data: { applicationId, name, keyPrefix, keyHash, expiresAt },
        select: apiKeyFields,
      })
      return { apiKey, key }
    })
  } catch (error) {
    if (error.code === 'P2002') throw new Error('Unable to generate a unique API key.')
    throw error
  }
}

async function listApiKeys(userId, applicationId, { page, limit, search, status, sortOrder }) {
  const now = new Date()
  const where = { applicationId, application: { userId } }
  if (search) where.name = { contains: search.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' }
  if (status === 'REVOKED') where.revokedAt = { not: null }
  if (status === 'EXPIRED') {
    where.revokedAt = null
    where.expiresAt = { lte: now }
  }
  if (status === 'ACTIVE') {
    where.revokedAt = null
    where.OR = [{ expiresAt: null }, { expiresAt: { gt: now } }]
  }

  return prisma.$transaction(async (transaction) => {
    const application = await transaction.application.findUnique({
      where: { id: applicationId, userId },
      select: { id: true },
    })
    if (!application) throw applicationNotFound()
    const records = await transaction.apiKey.findMany({
      where,
      select: apiKeyFields,
      orderBy: [{ createdAt: sortOrder }, { id: 'asc' }],
      skip: (page - 1) * limit,
      take: limit,
    })
    const total = await transaction.apiKey.count({ where })
    return {
      apiKeys: records.map((record) => serializeApiKey(record, now)),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    }
  }, { isolationLevel: 'RepeatableRead' })
}

async function getApiKey(userId, applicationId, keyId) {
  const record = await prisma.apiKey.findUnique({
    where: { id: keyId, applicationId, application: { userId } },
    select: apiKeyFields,
  })
  if (!record) throw apiKeyNotFound()
  return serializeApiKey(record, new Date())
}

async function revokeApiKey(userId, applicationId, keyId) {
  const where = { id: keyId, applicationId, application: { userId } }
  return prisma.$transaction(async (transaction) => {
    await transaction.apiKey.updateMany({
      where: { ...where, revokedAt: null },
      data: { revokedAt: new Date() },
    })
    const record = await transaction.apiKey.findUnique({ where, select: apiKeyFields })
    if (!record) throw apiKeyNotFound()
    return serializeApiKey(record, new Date())
  })
}

async function authenticateApiKey(keyHash, environment) {
  // Recheck revocation on the same row update that records successful use.
  const [context] = await prisma.$queryRaw`
    UPDATE api_keys AS key
    SET last_used_at = clock_timestamp()
    FROM applications AS application
    JOIN users AS owner ON owner.id = application.user_id
    WHERE key.key_hash = ${keyHash}::char(64)
      AND key.application_id = application.id
      AND key.revoked_at IS NULL
      AND (key.expires_at IS NULL OR key.expires_at > clock_timestamp())
      AND application.is_active
      AND owner.is_active
      AND application.environment = ${environment}::application_environment
    RETURNING key.id AS "keyId", application.id, application.user_id AS "userId",
      application.environment::text AS environment
  `
  return context
}

module.exports = { createApiKey, listApiKeys, getApiKey, revokeApiKey, authenticateApiKey }
