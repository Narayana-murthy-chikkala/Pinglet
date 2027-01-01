const { prisma } = require('../config/database')

function applicationNotFound() {
  return Object.assign(new Error('Application not found.'), {
    status: 404,
    code: 'APPLICATION_NOT_FOUND',
  })
}

function handleWriteError(error) {
  if (error.code === 'P2002') {
    throw Object.assign(new Error('An application with this name already exists in this environment.'), {
      status: 409,
      code: 'APPLICATION_NAME_CONFLICT',
    })
  }
  if (error.code === 'P2025') throw applicationNotFound()
  throw error
}

async function createApplication(userId, data) {
  return prisma.application.create({ data: { ...data, userId } }).catch(handleWriteError)
}

async function listApplications(userId, { page, limit, search, environment, isActive, sortBy, sortOrder }) {
  const where = { userId }
  if (environment !== undefined) where.environment = environment
  if (isActive !== undefined) where.isActive = isActive
  if (search) {
    // Escape PostgreSQL pattern characters so search matches literal text.
    where.name = { contains: search.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' }
  }

  const [applications, total] = await prisma.$transaction([
    prisma.application.findMany({
      where,
      skip: (page - 1) * limit,
      take: limit,
      orderBy: [{ [sortBy]: sortOrder }, { id: 'asc' }],
    }),
    prisma.application.count({ where }),
  ], { isolationLevel: 'RepeatableRead' })

  return { applications, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } }
}

async function getApplication(userId, id) {
  const application = await prisma.application.findUnique({ where: { id, userId } })
  if (!application) throw applicationNotFound()
  return application
}

async function updateApplication(userId, id, data) {
  const where = { id, userId }
  if (data.environment === undefined) {
    return prisma.application.update({ where, data }).catch(handleWriteError)
  }

  return prisma.$transaction(async (transaction) => {
    const [previous] = await transaction.$queryRaw`
      SELECT environment::text FROM applications
      WHERE id = ${id}::uuid AND user_id = ${userId}::uuid
      FOR UPDATE
    `
    if (!previous) throw applicationNotFound()
    const application = await transaction.application.update({ where, data })
    if (previous.environment !== application.environment) {
      await transaction.apiKey.updateMany({
        where: { applicationId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      })
    }
    return application
  }).catch(handleWriteError)
}

async function setApplicationStatus(userId, id, isActive) {
  return prisma.$transaction(async (transaction) => {
    const [application] = await transaction.$queryRaw`
      SELECT is_active AS "isActive" FROM applications
      WHERE id = ${id}::uuid AND user_id = ${userId}::uuid
      FOR UPDATE
    `
    if (!application) throw applicationNotFound()

    const where = { id, userId }
    if (application.isActive === isActive) return transaction.application.findUnique({ where })
    return transaction.application.update({ where, data: { isActive } })
  })
}

module.exports = { applicationNotFound, createApplication, listApplications, getApplication, updateApplication, setApplicationStatus }
