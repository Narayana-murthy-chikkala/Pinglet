const { z } = require('zod')
const { prisma } = require('../config/database')
const { fingerprint, notificationFingerprint } = require('../utils/idempotency')

const cursorId = z.uuid()
const summary = {
  id: true, status: true, priority: true, scheduledAt: true, version: true, createdAt: true, updatedAt: true,
}
const detail = {
  ...summary,
  deliveries: {
    orderBy: { channel: 'asc' },
    select: {
      id: true, channel: true, status: true, confirmationStatus: true, attemptCount: true,
      nextRetryAt: true, sentAt: true, deliveredAt: true, failureCode: true,
      attempts: {
        orderBy: { attemptNumber: 'asc' },
        select: { attemptNumber: true, status: true, startedAt: true, completedAt: true, durationMs: true },
      },
    },
  },
}
function apiError(status, code, message) {
  return Object.assign(new Error(message), { status, code })
}
function notFound() {
  return apiError(404, 'NOTIFICATION_NOT_FOUND', 'Notification not found.')
}

function serialize(record) {
  return {
    ...record,
    deliveries: record.deliveries.map(({ sentAt, nextRetryAt, ...delivery }) => ({
      ...delivery, acceptedAt: sentAt, nextAttemptAt: nextRetryAt,
    })),
  }
}
async function readDetail(db, applicationId, id) {
  const record = await db.notification.findUnique({ where: { id, applicationId }, select: detail })
  if (!record) throw notFound()
  return serialize(record)
}
function get(applicationId, id) {
  return prisma.$transaction((tx) => readDetail(tx, applicationId, id), { isolationLevel: 'RepeatableRead' })
}

async function submit(application, idempotencyKey, body) {
  const applicationId = application.id
  const requestFingerprint = notificationFingerprint(body)
  const key = { applicationId_idempotencyKey: { applicationId, idempotencyKey } }
  const identity = { id: true, requestFingerprint: true }
  return prisma.$transaction(async (tx) => {
    async function replay(existing) {
      if (existing.requestFingerprint !== requestFingerprint) {
        throw apiError(409, 'IDEMPOTENCY_KEY_REUSED', 'This key was used for a different notification.')
      }
      await tx.$queryRaw`SELECT id FROM notifications WHERE id = ${existing.id}::uuid AND application_id = ${applicationId}::uuid FOR SHARE`
      return { notification: await readDetail(tx, applicationId, existing.id), replayed: true }
    }

    const existing = await tx.notification.findUnique({ where: key, select: identity })
    if (existing) return replay(existing)

    const now = new Date()
    const scheduledAt = body.scheduledAt ? new Date(body.scheduledAt) : null
    const status = scheduledAt ? 'SCHEDULED' : 'ACCEPTED'
    const [created] = await tx.notification.createManyAndReturn({
      data: {
        applicationId, environment: application.environment, idempotencyKey, requestFingerprint,
        priority: body.priority, scheduledAt, metadata: body.metadata, status,
      },
      skipDuplicates: true, select: { id: true },
    })
    // READ COMMITTED makes the winning insert visible after ON CONFLICT waits.
    if (!created) return replay(await tx.notification.findUniqueOrThrow({ where: key, select: identity }))
    if (scheduledAt && (scheduledAt <= now || scheduledAt - now > 30 * 86400000)) {
      throw apiError(400, 'VALIDATION_ERROR', 'scheduledAt must be in the future and within 30 days.')
    }

    const deliveries = await tx.notificationDelivery.createManyAndReturn({
      data: body.deliveries.map((delivery) => ({ ...delivery, notificationId: created.id, status })),
      select: { id: true },
    })
    await tx.outboxEvent.createMany({
      data: deliveries.map(({ id }) => ({
        deliveryId: id, eventType: 'DISPATCH', eventVersion: 1, availableAt: scheduledAt ?? now,
      })),
    })
    return { notification: await readDetail(tx, applicationId, created.id), replayed: false }
  }, { isolationLevel: 'ReadCommitted' })
}

async function list(applicationId, { limit, cursor, ...filters }) {
  const { status, priority, channel, from, to, sortOrder } = filters
  const where = { applicationId, status, priority }
  if (channel) where.deliveries = { some: { channel } }
  if (from || to) where.createdAt = { gte: from, lte: to }
  const scope = fingerprint({ applicationId, ...filters })
  return prisma.$transaction(async (tx) => {
    let anchor
    if (cursor) {
      const decoded = Buffer.from(cursor, 'base64url').toString('utf8')
      const [id] = decoded.split('.')
      if (decoded !== id + '.' + scope || !cursorId.safeParse(id).success ||
          !await tx.notification.findUnique({ where: { id, applicationId }, select: { id: true } })) {
        throw apiError(400, 'VALIDATION_ERROR', 'Invalid notification history cursor.')
      }
      anchor = { id }
      where.NOT = { id }
    }
    const notifications = await tx.notification.findMany({
      where, select: summary, cursor: anchor, take: limit + 1,
      orderBy: [{ createdAt: sortOrder }, { id: sortOrder }],
    })
    let nextCursor = null
    if (notifications.length > limit) {
      notifications.pop()
      nextCursor = Buffer.from(notifications.at(-1).id + '.' + scope).toString('base64url')
    }
    return { notifications, pagination: { nextCursor } }
  }, { isolationLevel: 'RepeatableRead' })
}

const cancellable = ['ACCEPTED', 'SCHEDULED', 'QUEUED', 'RETRYING']
async function cancel(applicationId, id) {
  return prisma.$transaction(async (tx) => {
    // Future delivery claims take this same parent lock before changing a delivery.
    const [parent] = await tx.$queryRaw`
      SELECT status::text FROM notifications WHERE id = ${id}::uuid AND application_id = ${applicationId}::uuid
      FOR UPDATE
    `
    if (!parent) throw notFound()
    if (parent.status === 'CANCELLED') return readDetail(tx, applicationId, id)
    const blocked = await tx.notificationDelivery.findFirst({
      where: { notificationId: id, OR: [
        { status: { notIn: cancellable } }, { leaseToken: { not: null } }, { attempts: { some: {} } },
      ] },
      select: { id: true },
    })
    if (blocked || !cancellable.includes(parent.status)) {
      throw apiError(409, 'NOTIFICATION_NOT_CANCELLABLE', 'Dispatch has progressed beyond cancellation.')
    }
    await tx.notificationDelivery.updateMany({
      where: { notificationId: id },
      data: { status: 'CANCELLED', dispatchGeneration: { increment: 1 }, nextRetryAt: null },
    })
    await tx.outboxEvent.updateMany({
      where: { delivery: { notificationId: id }, eventType: 'DISPATCH', status: { in: ['PENDING', 'PROCESSING'] } },
      data: { status: 'CANCELLED', leaseToken: null, leaseExpiresAt: null },
    })
    const parentUpdate = await tx.notification.update({
      where: { id, applicationId }, data: { status: 'CANCELLED', version: { increment: 1 } }, select: { version: true },
    })
    await tx.outboxEvent.create({
      data: { notificationId: id, eventType: 'STATUS_CHANGED', eventVersion: parentUpdate.version, payload: { status: 'CANCELLED' } },
    })
    return readDetail(tx, applicationId, id)
  })
}

module.exports = { submit, list, get, cancel }
