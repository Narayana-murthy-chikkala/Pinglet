const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { prisma, disconnectDatabase } = require('../../src/config/database')

test('notification storage against PostgreSQL', async (suite) => {
  const email = 'notification-schema-' + randomUUID() + '@example.test'
  const notifications = { application: { user: { email } } }
  const deliveries = { notification: notifications }
  suite.after(async () => {
    try {
      await prisma.$transaction([
        prisma.outboxEvent.deleteMany({ where: { OR: [{ notification: notifications }, { delivery: deliveries }] } }),
        prisma.deliveryAttempt.deleteMany({ where: { delivery: deliveries } }),
        prisma.notificationDelivery.deleteMany({ where: deliveries }),
        prisma.notification.deleteMany({ where: notifications }),
        prisma.application.deleteMany({ where: { user: { email } } }),
        prisma.user.deleteMany({ where: { email } }),
      ])
      assert.equal(await prisma.user.count({ where: { email } }), 0)
    } finally {
      await disconnectDatabase()
    }
  })

  const owner = await prisma.user.create({
    data: {
      email, fullName: 'Schema verification', passwordHash: 'unused', isActive: false,
      applications: { create: [{ name: 'First' }, { name: 'Second' }] },
    },
    include: { applications: true },
  })
  const [first, second] = owner.applications
  const request = {
    applicationId: first.id, environment: first.environment,
    idempotencyKey: 'invoice-123', requestFingerprint: 'a'.repeat(64),
  }
  const emailDelivery = { channel: 'EMAIL', recipient: { email }, content: { subject: 'Test', text: 'Example' } }

  await suite.test('concurrent submissions have one winner per application', async () => {
    const writes = await Promise.allSettled([
      prisma.notification.create({ data: request }),
      prisma.notification.create({ data: { ...request, requestFingerprint: 'b'.repeat(64) } }),
    ])
    assert.equal(writes.filter((write) => write.status === 'fulfilled').length, 1)
    assert.equal(writes.find((write) => write.status === 'rejected').reason.code, 'P2002')
    assert.equal(await prisma.notification.count({ where: { applicationId: first.id } }), 1)
    const other = await prisma.notification.create({ data: { ...request, applicationId: second.id } })
    assert.equal(other.idempotencyKey, request.idempotencyKey)
  })

  await suite.test('scheduled request, four channel deliveries and their dispatch events commit together', async () => {
    const scheduledAt = new Date(Date.now() + 60_000)
    const notification = await prisma.$transaction(async (tx) => {
      const parent = await tx.notification.create({
        data: { ...request, idempotencyKey: 'scheduled', status: 'SCHEDULED', scheduledAt },
      })
      for (const data of [
        emailDelivery,
        { channel: 'SMS', recipient: { phoneNumber: '+12025550123' }, content: { text: 'Example' } },
        { channel: 'PUSH', recipient: { deviceToken: 'test-device' }, content: { title: 'Example' } },
        { channel: 'IN_APP', recipient: { userId: 'example' }, content: { title: 'Example' } },
      ]) {
        const delivery = await tx.notificationDelivery.create({
          data: { ...data, notificationId: parent.id, status: 'SCHEDULED' },
        })
        await tx.outboxEvent.create({
          data: { eventType: 'DISPATCH', deliveryId: delivery.id, eventVersion: 1, availableAt: scheduledAt },
        })
      }
      return parent
    })
    const channels = await prisma.notificationDelivery.findMany({
      where: { notificationId: notification.id }, include: { outboxEvents: true },
    })
    assert.equal(channels.length, 4)
    for (const channel of channels) {
      assert.equal(channel.outboxEvents.length, 1)
      const [event] = channel.outboxEvents
      assert.equal(event.status, 'PENDING')
      assert.deepEqual(event.payload, {})
      assert.deepEqual(event.availableAt, scheduledAt)
    }
    await assert.rejects(prisma.notificationDelivery.create({
      data: { ...emailDelivery, notificationId: notification.id },
    }), { code: 'P2002' })

    const deliveryId = channels.find((row) => row.channel === 'EMAIL').id
    const attempt = { deliveryId, provider: 'test-provider', attemptNumber: 1, dispatchGeneration: 1 }
    await prisma.deliveryAttempt.create({ data: attempt })
    await prisma.deliveryAttempt.create({ data: { ...attempt, attemptNumber: 2, dispatchGeneration: 2 } })
    await assert.rejects(prisma.deliveryAttempt.create({ data: attempt }), { code: 'P2002' })
    assert.deepEqual((await prisma.deliveryAttempt.findMany({
      where: { deliveryId }, orderBy: { attemptNumber: 'asc' }, select: { attemptNumber: true },
    })).map((row) => row.attemptNumber), [1, 2])

    const dispatch = { deliveryId, eventType: 'DISPATCH', eventVersion: 1 }
    await assert.rejects(prisma.outboxEvent.create({ data: dispatch }), { code: 'P2002' })
    const change = { notificationId: notification.id, eventType: 'STATUS_CHANGED', eventVersion: 1,
      payload: { status: 'SCHEDULED' } }
    await prisma.outboxEvent.create({ data: change })
    await assert.rejects(prisma.outboxEvent.create({ data: change }), { code: 'P2002' })
    for (const invalid of [
      { ...dispatch, eventVersion: 2, notificationId: notification.id },
      { ...dispatch, eventVersion: 2, payload: { recipient: email } },
      { ...dispatch, eventVersion: 2, status: 'PROCESSING' },
    ]) {
      await assert.rejects(prisma.outboxEvent.create({ data: invalid }), /23514/)
    }
    for (const deletion of [
      prisma.application.delete({ where: { id: first.id } }),
      prisma.notification.delete({ where: { id: notification.id } }),
      prisma.notificationDelivery.delete({ where: { id: deliveryId } }),
    ]) await assert.rejects(deletion, { code: 'P2003' })
  })

  await suite.test('a failed outbox write rolls the entire acceptance transaction back', async () => {
    const id = randomUUID()
    const deliveryId = randomUUID()
    const event = { deliveryId, eventType: 'DISPATCH', eventVersion: 1 }
    await assert.rejects(prisma.$transaction([
      prisma.notification.create({ data: { ...request, id, idempotencyKey: 'rollback' } }),
      prisma.notificationDelivery.create({ data: { ...emailDelivery, id: deliveryId, notificationId: id } }),
      prisma.outboxEvent.create({ data: event }),
      prisma.outboxEvent.create({ data: event }),
    ]), { code: 'P2002' })
    assert.equal(await prisma.notification.count({ where: { id } }), 0)
    assert.equal(await prisma.notificationDelivery.count({ where: { id: deliveryId } }), 0)
    assert.equal(await prisma.outboxEvent.count({ where: { deliveryId } }), 0)
  })

  await suite.test('PostgreSQL enforces parent references and enum values', async () => {
    await assert.rejects(prisma.notification.create({ data: { ...request, applicationId: randomUUID() } }), { code: 'P2003' })
    await assert.rejects(prisma.notificationDelivery.create({
      data: { ...emailDelivery, notificationId: randomUUID() },
    }), { code: 'P2003' })
    await assert.rejects(prisma.deliveryAttempt.create({
      data: { deliveryId: randomUUID(), provider: 'test', dispatchGeneration: 1, attemptNumber: 1 },
    }), { code: 'P2003' })
    await assert.rejects(prisma.outboxEvent.create({
      data: { eventType: 'DISPATCH', deliveryId: randomUUID(), eventVersion: 1 },
    }), { code: 'P2003' })
    await assert.rejects(prisma.$queryRaw`SELECT 'FAX'::notification_channel`, { code: 'P2010' })
    await assert.rejects(prisma.$queryRaw`SELECT 'PARTIALLY_DELIVERED'::delivery_status`, { code: 'P2010' })
  })
})
