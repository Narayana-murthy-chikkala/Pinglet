const { test } = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { randomUUID } = require('node:crypto')
const app = require('../../src/app')
const { prisma, disconnectDatabase } = require('../../src/config/database')
const { generateApiKey } = require('../../src/utils/apiKey')
const { notificationFingerprint } = require('../../src/utils/idempotency')

test('external notification API against PostgreSQL', async (suite) => {
  const email = 'notification-api-' + randomUUID() + '@example.test'
  const owned = { application: { user: { email } } }
  const deliveryScope = { notification: owned }
  const server = app.listen(0, '127.0.0.1')
  suite.after(async () => {
    try {
      await new Promise((resolve) => server.close(resolve))
      await prisma.$transaction([
        prisma.outboxEvent.deleteMany({ where: { OR: [{ notification: owned }, { delivery: deliveryScope }] } }),
        prisma.deliveryAttempt.deleteMany({ where: { delivery: deliveryScope } }),
        prisma.notificationDelivery.deleteMany({ where: deliveryScope }),
        prisma.notification.deleteMany({ where: owned }),
        prisma.apiKey.deleteMany({ where: owned }),
        prisma.application.deleteMany({ where: { user: { email } } }),
        prisma.user.deleteMany({ where: { email } }),
      ])
      assert.equal(await prisma.user.count({ where: { email } }), 0)
    } finally {
      await disconnectDatabase()
    }
  })
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port + '/api/v1/notifications'
  const owner = await prisma.user.create({ data: { fullName: 'Notification test', email, passwordHash: 'unused' } })
  async function application(name) {
    const { key, keyHash, keyPrefix } = generateApiKey('DEVELOPMENT')
    const record = await prisma.application.create({
      data: { userId: owner.id, name, apiKeys: { create: { name, keyHash, keyPrefix } } },
    })
    return { ...record, key }
  }
  const first = await application('First')
  const other = await application('Second')
  const mail = { channel: 'EMAIL', recipient: { email }, content: { subject: 'Invoice', text: 'Private invoice body' } }
  const sms = { channel: 'SMS', recipient: { phoneNumber: '+12025550123' }, content: { text: 'SMS example' } }
  const push = { channel: 'PUSH', recipient: { deviceToken: 'device-test' }, content: { title: 'Alert', body: 'Push example' } }
  const inApp = { channel: 'IN_APP', recipient: { userId: 'customer-1' }, content: { title: 'Alert', body: 'Inbox example' } }
  async function request(method, path = '', { body, key = first.key, idem } = {}) {
    const headers = { 'X-API-Key': key }
    if (idem !== undefined) headers['Idempotency-Key'] = idem
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const response = await fetch(url + path, { method, headers, body: JSON.stringify(body) })
    return { status: response.status, headers: response.headers, data: await response.json() }
  }
  const submit = (body = { deliveries: [mail] }, idem = randomUUID(), key) =>
    request('POST', '', { body, idem, key })
  async function expectError(promise, status, code) {
    const response = await promise
    assert.equal(response.status, status)
    assert.equal(response.data.error.code, code)
  }

  await suite.test('single channel commits only accepted work and a safe dispatch pointer', async () => {
    const result = await submit()
    assert.equal(result.status, 202)
    const { notification } = result.data
    assert.equal(result.headers.get('location'), '/api/v1/notifications/' + notification.id)
    assert.equal(result.headers.get('cache-control'), 'no-store')
    assert.equal(notification.status, 'ACCEPTED')
    assert.equal(notification.deliveries[0].attemptCount, 0)
    assert.equal(notification.deliveries[0].acceptedAt, null)
    assert.deepEqual((await request('GET', '/' + notification.id)).data, result.data)
    assert.equal(JSON.stringify(notification).includes(email), false)
    const [row] = await prisma.notificationDelivery.findMany({
      where: { notificationId: notification.id }, include: { outboxEvents: true },
    })
    assert.deepEqual(row.recipient, mail.recipient)
    assert.deepEqual(row.content, mail.content)
    assert.equal(row.outboxEvents.length, 1)
    assert.equal(row.outboxEvents[0].status, 'PENDING')
    assert.deepEqual(row.outboxEvents[0].payload, {})
  })

  await suite.test('multi-channel scheduling, canonical replay, conflicts and independent application keys', async () => {
    const idem = randomUUID()
    const scheduledAt = new Date(Date.now() + 3600000).toISOString()
    const deliveries = [mail, sms, push, inApp]
    const body = { scheduledAt, deliveries, metadata: { referenceId: 'invoice-123', category: 'billing' } }
    const result = await submit(body, idem)
    assert.equal(result.status, 202)
    const { notification } = result.data
    assert.equal(notification.status, 'SCHEDULED')
    assert.equal(notification.deliveries.length, 4)
    assert.ok(notification.deliveries.every((delivery) => delivery.status === 'SCHEDULED'))
    assert.equal(await prisma.outboxEvent.count({
      where: { delivery: { notificationId: notification.id }, availableAt: scheduledAt, eventType: 'DISPATCH' },
    }), 4)
    const replay = await submit({
      metadata: { category: 'billing', referenceId: 'invoice-123' }, priority: 'NORMAL',
      deliveries: [...deliveries].reverse(), scheduledAt: scheduledAt.replace('Z', '+00:00'),
    }, idem)
    assert.equal(replay.status, 200)
    assert.equal(replay.headers.get('idempotency-replayed'), 'true')
    assert.deepEqual(replay.data, result.data)
    await expectError(submit({ ...body, priority: 'HIGH' }, idem), 409, 'IDEMPOTENCY_KEY_REUSED')
    assert.equal((await submit(body, idem, other.key)).status, 202)
    await expectError(request('GET', '/' + notification.id, { key: other.key }), 404, 'NOTIFICATION_NOT_FOUND')
    await expectError(request('POST', '/' + notification.id + '/cancel', { key: other.key }), 404, 'NOTIFICATION_NOT_FOUND')
  })

  await suite.test('concurrent submissions produce exactly one notification and dispatch event', async () => {
    const idem = randomUUID()
    const results = await Promise.all(Array.from({ length: 6 }, () => submit(undefined, idem)))
    assert.equal(results.filter((r) => r.status === 202).length, 1)
    assert.equal(results.filter((r) => r.status === 200).length, 5)
    assert.equal(new Set(results.map((r) => r.data.notification.id)).size, 1)
    assert.equal(await prisma.outboxEvent.count({
      where: { delivery: { notification: { applicationId: first.id, idempotencyKey: idem } } },
    }), 1)
  })

  await suite.test('a stored scheduled request remains replayable after its due time', async () => {
    const scheduledAt = new Date(Date.now() - 60000).toISOString()
    const body = { scheduledAt, priority: 'NORMAL', deliveries: [mail] }
    const idempotencyKey = randomUUID()
    const stored = await prisma.notification.create({
      data: {
        applicationId: first.id, environment: first.environment, idempotencyKey,
        requestFingerprint: notificationFingerprint(body), scheduledAt, status: 'SCHEDULED',
        deliveries: { create: {
          ...mail, status: 'SCHEDULED',
          outboxEvents: { create: { eventType: 'DISPATCH', eventVersion: 1, availableAt: scheduledAt } },
        } },
      },
    })
    const result = await submit(body, idempotencyKey)
    assert.equal(result.status, 200)
    assert.equal(result.data.notification.id, stored.id)
    await expectError(submit(body), 400, 'VALIDATION_ERROR')
  })

  await suite.test('rejects malformed inputs, tenant overrides, oversized content and invalid schedules', async () => {
    for (const body of [
      {}, { deliveries: [] }, { deliveries: [mail, mail] }, { applicationId: other.id, deliveries: [mail] },
      { deliveries: [{ ...mail, recipient: { email: 'bad' } }] }, { deliveries: [{ ...sms, recipient: { phoneNumber: '123' } }] },
      { deliveries: [{ ...push, recipient: { deviceToken: '' } }] }, { deliveries: [{ ...inApp, recipient: { userId: ' ' } }] },
      { deliveries: [{ ...mail, content: { subject: 'a\nb', text: 'test' } }] },
      { deliveries: [{ ...sms, content: { text: 'x'.repeat(481) } }] }, { deliveries: [push], metadata: { secret: 'x' } },
      { deliveries: [mail], scheduledAt: new Date(Date.now() - 1000).toISOString() },
      { deliveries: [mail], scheduledAt: new Date(Date.now() + 31 * 86400000).toISOString() },
    ]) await expectError(submit(body), 400, 'VALIDATION_ERROR')
    await expectError(request('POST', '', { body: { deliveries: [mail] } }), 400, 'VALIDATION_ERROR')
    await expectError(submit({ deliveries: [mail] }, 'bad key'), 400, 'VALIDATION_ERROR')
    await expectError(submit({ huge: 'x'.repeat(17000) }), 413, 'PAYLOAD_TOO_LARGE')
    await expectError(request('GET', '/not-a-uuid'), 400, 'VALIDATION_ERROR')
    for (const query of ['limit=101', 'channel=FAX', 'from=bad', 'sortOrder=random', 'applicationId=x']) {
      await expectError(request('GET', '?' + query), 400, 'VALIDATION_ERROR')
    }
  })

  await suite.test('API key validity, revocation, expiration and application activation guard intake', async () => {
    await expectError(submit(undefined, randomUUID(), 'invalid'), 401, 'INVALID_API_KEY')
    const fixture = await application('Suspended')
    await prisma.application.update({ where: { id: fixture.id }, data: { isActive: false } })
    const attempt = () => submit(undefined, randomUUID(), fixture.key)
    await expectError(attempt(), 401, 'INVALID_API_KEY')
    await prisma.application.update({ where: { id: fixture.id }, data: { isActive: true } })
    await prisma.apiKey.updateMany({ where: { applicationId: fixture.id }, data: { expiresAt: new Date(0) } })
    await expectError(attempt(), 401, 'INVALID_API_KEY')
    await prisma.apiKey.updateMany({ where: { applicationId: fixture.id }, data: { expiresAt: null, revokedAt: new Date() } })
    await expectError(attempt(), 401, 'INVALID_API_KEY')
    assert.equal(await prisma.notification.count({ where: { applicationId: fixture.id } }), 0)
  })

  await suite.test('a real outbox constraint failure rolls back intake and the key can be retried', async () => {
    const idem = randomUUID()
    const original = prisma.$transaction
    let failureCode
    let deliveryIds
    prisma.$transaction = (callback, options) => original.call(prisma, (tx) => callback({
      notification: tx.notification,
      notificationDelivery: tx.notificationDelivery,
      outboxEvent: {
        async createMany({ data }) {
          deliveryIds = data.map((row) => row.deliveryId)
          try {
            return await tx.outboxEvent.createMany({ data: [...data, data[0]] })
          } catch (error) {
            failureCode = error.code
            throw error
          }
        },
      },
    }), options)
    try {
      await expectError(submit({ deliveries: [mail, sms] }, idem), 500, 'INTERNAL_SERVER_ERROR')
    } finally {
      prisma.$transaction = original
    }
    assert.equal(failureCode, 'P2002')
    assert.equal(await prisma.notification.count({ where: { applicationId: first.id, idempotencyKey: idem } }), 0)
    assert.equal(await prisma.notificationDelivery.count({ where: { id: { in: deliveryIds } } }), 0)
    assert.equal(await prisma.outboxEvent.count({ where: { deliveryId: { in: deliveryIds } } }), 0)
    assert.equal((await submit({ deliveries: [mail, sms] }, idem)).status, 202)
  })

  await suite.test('history scopes keyset pagination to application, filters and sort direction', async () => {
    const fixture = await application('History')
    const ids = []
    for (const item of [sms, push, sms, sms]) {
      const result = await submit({ priority: 'HIGH', deliveries: [item] }, randomUUID(), fixture.key)
      ids.push(result.data.notification.id)
    }
    const query = '?priority=HIGH&channel=SMS&status=ACCEPTED&sortOrder=asc&from=2000-01-01T00:00:00Z&to=2099-01-01T00:00:00Z&limit=2'
    const history = (path, key = fixture.key) => request('GET', path, { key })
    const page = (await history(query)).data
    assert.deepEqual(page.notifications.map((n) => n.id), [ids[0], ids[2]])
    assert.ok(!('deliveries' in page.notifications[0]))
    const next = '&cursor=' + page.pagination.nextCursor
    const last = (await history(query + next)).data
    assert.deepEqual(last.notifications.map((n) => n.id), [ids[3]])
    assert.equal(last.pagination.nextCursor, null)
    assert.deepEqual((await history('?sortOrder=desc')).data.notifications.map((n) => n.id), [...ids].reverse())
    for (const filter of ['priority=LOW', 'status=CANCELLED', 'to=2000-01-01T00:00:00Z']) {
      assert.deepEqual((await history('?' + filter)).data.notifications, [])
    }
    await expectError(history(query.replace('SMS', 'PUSH') + next), 400, 'VALIDATION_ERROR')
    await expectError(history(query + next, other.key), 400, 'VALIDATION_ERROR')
    assert.equal((await request('POST', '/' + ids[2] + '/cancel', { key: fixture.key })).status, 200)
    assert.deepEqual((await history(query + next)).data.notifications.map((n) => n.id), [ids[3]])
  })

  await suite.test('concurrent cancellations invalidate all dispatch generations and replay current state', async () => {
    const idem = randomUUID()
    const body = { deliveries: [mail, sms], scheduledAt: new Date(Date.now() + 60000).toISOString() }
    const { id } = (await submit(body, idem)).data.notification
    const cancel = () => request('POST', '/' + id + '/cancel')
    const results = await Promise.all([cancel(), cancel()])
    assert.deepEqual(results.map((r) => r.status), [200, 200])
    assert.deepEqual(results[0].data, results[1].data)
    assert.equal(results[0].data.notification.status, 'CANCELLED')
    assert.equal(await prisma.notificationDelivery.count({ where: { notificationId: id, status: 'CANCELLED', dispatchGeneration: 2 } }), 2)
    assert.equal(await prisma.outboxEvent.count({ where: { delivery: { notificationId: id }, status: 'CANCELLED' } }), 2)
    assert.equal(await prisma.outboxEvent.count({ where: { notificationId: id, eventType: 'STATUS_CHANGED' } }), 1)
    assert.deepEqual((await submit(body, idem)).data, results[0].data)
  })

  await suite.test('cancellation observes a competing worker claim and persisted send intent', async () => {
    const { id, deliveries } = (await submit()).data.notification
    const deliveryId = deliveries[0].id
    let cancellation
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM notifications WHERE id = ${id}::uuid FOR UPDATE`
      cancellation = request('POST', '/' + id + '/cancel')
      await tx.notificationDelivery.update({ where: { id: deliveryId }, data: { status: 'PROCESSING' } })
    })
    await expectError(cancellation, 409, 'NOTIFICATION_NOT_CANCELLABLE')
    await prisma.notificationDelivery.update({
      where: { id: deliveryId }, data: { status: 'RETRYING', nextRetryAt: new Date(),
        attempts: { create: { attemptNumber: 1, dispatchGeneration: 1, provider: 'internal-test-provider' } } },
    })
    await expectError(request('POST', '/' + id + '/cancel'), 409, 'NOTIFICATION_NOT_CANCELLABLE')
    const [safe] = (await request('GET', '/' + id)).data.notification.deliveries[0].attempts
    assert.deepEqual(Object.keys(safe).sort(), ['attemptNumber', 'completedAt', 'durationMs', 'startedAt', 'status'])
  })
})
