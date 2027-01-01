const { prisma } = require('../config/database')
const { publishNotificationEvent } = require('../queues/publisher')

const dispatchable = ['ACCEPTED', 'SCHEDULED', 'RETRYING', 'QUEUED']
const publishErrors = new Set([
  'INVALID_EVENT', 'UNROUTABLE', 'PUBLISH_TIMEOUT', 'PUBLISH_UNCONFIRMED',
  'PUBLISH_FAILED', 'BROKER_UNAVAILABLE', 'BROKER_BACKPRESSURE',
])

function claimEvents({ batchSize, leaseMs }) {
  return prisma.$queryRaw`
    WITH candidates AS (
      SELECT id
      FROM notification_outbox
      WHERE (status = 'PENDING' AND available_at <= statement_timestamp())
         OR (status = 'PROCESSING' AND lease_expires_at <= statement_timestamp())
      ORDER BY available_at, id
      LIMIT ${batchSize}
      FOR UPDATE SKIP LOCKED
    )
    UPDATE notification_outbox AS event
    SET status = 'PROCESSING', lease_token = gen_random_uuid(),
        lease_expires_at = clock_timestamp() + ${leaseMs} * interval '1 millisecond'
    FROM candidates
    WHERE event.id = candidates.id
    RETURNING event.id, event.lease_token AS "leaseToken", event.event_type::text AS "eventType",
      COALESCE(event.notification_id, (
        SELECT notification_id FROM notification_deliveries WHERE id = event.delivery_id
      )) AS "notificationId"
  `
}

async function lockNotification(tx, id) {
  const [notification] = await tx.$queryRaw`
    SELECT id, application_id AS "applicationId", priority::text, status::text,
      scheduled_at AS "scheduledAt", clock_timestamp() AS "now"
    FROM notifications WHERE id = ${id}::uuid FOR UPDATE
  `
  return notification
}

function setOutcome(db, claim, status, { errorCode = null, delayMs = null } = {}) {
  return db.$executeRaw`
    UPDATE notification_outbox
    SET status = ${status}::outbox_event_status, last_error_code = ${errorCode},
        available_at = COALESCE(clock_timestamp() + ${delayMs}::integer * interval '1 millisecond', available_at),
        published_at = CASE WHEN ${status} = 'PUBLISHED' THEN clock_timestamp() END,
        lease_token = NULL, lease_expires_at = NULL
    WHERE id = ${claim.id}::uuid AND status = 'PROCESSING' AND lease_token = ${claim.leaseToken}::uuid
      AND lease_expires_at > clock_timestamp()
  `
}

function preparePublish(claim, { leaseMs, maxAttempts }) {
  return prisma.$transaction(async (tx) => {
    // Cancellation and future delivery claims also lock the notification first.
    const parent = await lockNotification(tx, claim.notificationId)
    const row = await tx.outboxEvent.findUnique({
      where: { id: claim.id, status: 'PROCESSING', leaseToken: claim.leaseToken },
      select: {
        eventVersion: true, payload: true, publishAttempts: true,
        delivery: { select: { id: true, status: true, channel: true, dispatchGeneration: true, nextRetryAt: true } },
      },
    })
    if (!parent || !row) return null
    const { delivery } = row
    if (claim.eventType === 'DISPATCH') {
      if (parent.status === 'CANCELLED' || delivery.dispatchGeneration !== row.eventVersion ||
          !dispatchable.includes(delivery.status)) {
        await setOutcome(tx, claim, 'CANCELLED')
        return null
      }
      const dueAt = Math.max(parent.scheduledAt?.getTime() ?? 0, delivery.nextRetryAt?.getTime() ?? 0)
      if (dueAt > parent.now.getTime()) {
        // Leave the original error information intact when correcting a premature due time.
        await tx.$executeRaw`
          UPDATE notification_outbox SET status = 'PENDING', available_at = ${new Date(dueAt)},
              lease_token = NULL, lease_expires_at = NULL
          WHERE id = ${claim.id}::uuid AND status = 'PROCESSING' AND lease_token = ${claim.leaseToken}::uuid
            AND lease_expires_at > clock_timestamp()
        `
        return null
      }
    }
    if (row.publishAttempts >= maxAttempts) {
      await setOutcome(tx, claim, 'FAILED', { errorCode: 'ATTEMPTS_EXHAUSTED' })
      return null
    }
    const [attempt] = await tx.$queryRaw`
      UPDATE notification_outbox
      SET publish_attempts = publish_attempts + 1, last_attempt_at = clock_timestamp(),
          lease_expires_at = clock_timestamp() + ${leaseMs} * interval '1 millisecond'
      WHERE id = ${claim.id}::uuid AND status = 'PROCESSING' AND lease_token = ${claim.leaseToken}::uuid
        AND lease_expires_at > clock_timestamp()
      RETURNING publish_attempts AS "number"
    `
    if (!attempt) return null

    const event = {
      eventId: claim.id, eventType: claim.eventType, notificationId: parent.id, applicationId: parent.applicationId,
    }
    if (claim.eventType === 'STATUS_CHANGED') {
      Object.assign(event, { version: row.eventVersion, status: row.payload.status })
    } else {
      Object.assign(event, { deliveryId: delivery.id, channel: delivery.channel.toLowerCase(), dispatchGeneration: row.eventVersion })
      if (claim.eventType === 'DISPATCH') event.priority = parent.priority.toLowerCase()
    }
    return { event, attemptNumber: attempt.number }
  })
}

function recordPublished(claim, event) {
  if (event.eventType !== 'DISPATCH') return setOutcome(prisma, claim, 'PUBLISHED')
  return prisma.$transaction(async (tx) => {
    const parent = await lockNotification(tx, event.notificationId)
    if (!parent || !await setOutcome(tx, claim, 'PUBLISHED')) return
    const { count } = await tx.notificationDelivery.updateMany({
      where: {
        id: event.deliveryId, dispatchGeneration: event.dispatchGeneration,
        status: { in: ['ACCEPTED', 'SCHEDULED', 'RETRYING'] },
      },
      data: { status: 'QUEUED', nextRetryAt: null },
    })
    if (!count) return
    // One delivery is now queued. Processing and retrying are the only higher-priority states.
    const outstanding = await tx.notificationDelivery.findMany({
      where: { notificationId: parent.id, status: { in: ['PROCESSING', 'RETRYING'] } },
      select: { status: true },
    })
    let status = 'QUEUED'
    if (outstanding.some((delivery) => delivery.status === 'PROCESSING')) status = 'PROCESSING'
    else if (outstanding.length) status = 'RETRYING'
    const { version } = await tx.notification.update({
      where: { id: parent.id }, data: { status, version: { increment: 1 } }, select: { version: true },
    })
    await tx.outboxEvent.create({
      data: { notificationId: parent.id, eventType: 'STATUS_CHANGED', eventVersion: version, payload: { status } },
    })
  })
}

function retryDelay(attempt, { retryBaseMs, retryMaxMs }) {
  const limit = Math.min(retryMaxMs, retryBaseMs * 2 ** (attempt - 1))
  return Math.ceil(limit * (0.5 + Math.random() * 0.5))
}

async function publishClaim(claim, settings) {
  const prepared = await preparePublish(claim, settings)
  if (!prepared) return
  const { event, attemptNumber } = prepared
  try {
    await publishNotificationEvent(event)
  } catch (error) {
    const errorCode = publishErrors.has(error?.code) ? error.code : 'PUBLISH_FAILED'
    if (errorCode === 'INVALID_EVENT' || attemptNumber >= settings.maxAttempts) {
      if (await setOutcome(prisma, claim, 'FAILED', { errorCode })) {
        console.warn('Outbox event %s requires inspection (%s).', claim.id, errorCode)
      }
      return
    }
    await setOutcome(prisma, claim, 'PENDING', { errorCode, delayMs: retryDelay(attemptNumber, settings) })
    return
  }
  // If this write fails after a confirm, leave the lease to expire and retry the same event ID.
  await recordPublished(claim, event)
}

async function processOutboxBatch(settings, signal) {
  if (signal?.aborted) return 0
  const claims = await claimEvents(settings)
  const outcomes = await Promise.allSettled(claims.map((claim) => publishClaim(claim, settings)))
  const failed = outcomes.find((result) => result.status === 'rejected')
  if (failed) throw failed.reason
  return claims.length
}

module.exports = { claimEvents, publishClaim, processOutboxBatch, retryDelay }
