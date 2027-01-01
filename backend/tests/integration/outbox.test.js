const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { once } = require('node:events')
const { execFile } = require('node:child_process')
const path = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { promisify } = require('node:util')
const { Client } = require('pg')
const amqp = require('amqplib')
const dotenv = require('dotenv')

const exec = promisify(execFile)
const backend = path.resolve(__dirname, '../..')
const root = path.resolve(backend, '..')
const compose = (...args) => exec('docker', ['compose', ...args], { cwd: root, timeout: 90_000 })
const startBroker = () => compose('up', '-d', '--wait', '--wait-timeout', '60', 'rabbitmq')
const settings = {
  batchSize: 8, leaseMs: 30_000, pollMs: 50, idleMaxMs: 200, retryBaseMs: 400, retryMaxMs: 2000, maxAttempts: 5,
}

async function waitFor(check, message, maxWait = 30_000) {
  const deadline = Date.now() + maxWait
  while (Date.now() < deadline) {
    const value = await check()
    if (value) return value
    await delay(50)
  }
  assert.fail(message)
}

test('transactional outbox against isolated PostgreSQL and RabbitMQ', {
  skip: process.env.RUN_OUTBOX_TESTS !== '1',
}, async (suite) => {
  dotenv.config({ path: [path.join(backend, '.env'), path.join(root, '.env')], quiet: true })
  const suffix = randomUUID().replaceAll('-', '')
  // Use disposable storage so the worker cannot claim real application events.
  const database = 'notifyhub_test_' + suffix
  const vhost = 'notifyhub-outbox-' + suffix
  const admin = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 })
  await admin.connect()
  let disconnectTestDb
  let databaseCreated = false
  suite.after(async () => {
    try {
      await disconnectTestDb?.()
      if (databaseCreated) await admin.query('DROP DATABASE "' + database + '"')
    } finally {
      await admin.end()
    }
  })
  await admin.query('CREATE DATABASE "' + database + '"')
  databaseCreated = true
  const dbUrl = new URL(process.env.DATABASE_URL)
  dbUrl.pathname = '/' + database
  process.env.DATABASE_URL = dbUrl.href
  const { prisma, disconnectDatabase } = require('../../src/config/database')
  disconnectTestDb = disconnectDatabase
  const prismaCli = path.join(backend, 'node_modules/prisma/build/index.js')
  await exec(process.execPath, [prismaCli, 'migrate', 'deploy'], { cwd: backend, timeout: 30_000 })

  const { startRabbitmq, stopRabbitmq, rabbitmqStatus } = require('../../src/config/rabbitmq')
  const { claimEvents, publishClaim, processOutboxBatch } = require('../../src/services/outboxService')
  const { runOutboxWorker } = require('../../src/workers/outboxWorker')
  const { generateApiKey } = require('../../src/utils/apiKey')
  const user = process.env.RABBITMQ_DEFAULT_USER
  const pass = process.env.RABBITMQ_DEFAULT_PASS
  assert.ok(user && pass, 'Configure the local RabbitMQ credentials.')
  async function management(resource, method, body) {
    const authorization = 'Basic ' + Buffer.from(user + ':' + pass).toString('base64')
    const result = await fetch('http://127.0.0.1:15672/api/' + resource, {
      method, headers: { Authorization: authorization, 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
    })
    assert.ok(result.ok, 'RabbitMQ management returned ' + result.status + ' for ' + resource)
  }
  await management('vhosts/' + vhost, 'PUT', {})
  let reader
  suite.after(async () => {
    await stopRabbitmq()
    try {
      if (reader) await reader.close()
    } finally {
      await management('vhosts/' + vhost, 'DELETE')
    }
  })
  await management('permissions/' + vhost + '/' + encodeURIComponent(user), 'PUT', {
    configure: '.*', write: '.*', read: '.*',
  })
  const amqpUrl = new URL('amqp://127.0.0.1:5672/' + vhost)
  amqpUrl.username = user
  amqpUrl.password = pass
  process.env.RABBITMQ_URL = amqpUrl.href
  const ready = () => waitFor(() => rabbitmqStatus() === 'ready', 'RabbitMQ publisher did not become ready.')
  startRabbitmq()
  await ready()

  const app = require('../../src/app')
  const server = app.listen(0, '127.0.0.1')
  suite.after(() => new Promise((resolve) => server.close(resolve)))
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port + '/api/v1/notifications'
  const email = 'outbox@example.test'
  const { key, keyHash, keyPrefix } = generateApiKey('DEVELOPMENT')
  await prisma.user.create({
    data: {
      email, fullName: 'Outbox test', passwordHash: 'unused',
      applications: { create: { name: 'Outbox test', apiKeys: { create: { name: 'Outbox test key', keyHash, keyPrefix } } } },
    },
  })
  const mail = { channel: 'EMAIL', recipient: { email }, content: { subject: 'Test', text: 'Private content' } }
  const sms = { channel: 'SMS', recipient: { phoneNumber: '+12025550123' }, content: { text: 'Private content' } }
  const push = { channel: 'PUSH', recipient: { deviceToken: 'fixture' }, content: { title: 'Test', body: 'Private content' } }
  const inbox = { channel: 'IN_APP', recipient: { userId: 'fixture' }, content: { title: 'Test', body: 'Private content' } }
  async function request(method, suffix = '', body, status = 200) {
    const result = await fetch(base + suffix, {
      method, headers: { 'X-API-Key': key, 'Idempotency-Key': randomUUID(), 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    assert.equal(result.status, status)
    return (await result.json()).notification
  }
  const submit = (deliveries = [mail], fields) => request('POST', '', { deliveries, ...fields }, 202)
  const dispatches = (id) => prisma.outboxEvent.findMany({ where: { eventType: 'DISPATCH', delivery: { notificationId: id } } })
  const event = (id) => prisma.outboxEvent.findUniqueOrThrow({ where: { id } })
  let channel
  async function read(queue) {
    const message = await waitFor(() => channel.get(queue), 'Message missing in ' + queue, 5000)
    channel.ack(message)
    assert.equal(message.properties.messageId, JSON.parse(message.content).eventId)
    return message
  }
  function startLoop(config = settings) {
    const abort = new AbortController()
    const done = runOutboxWorker(config, abort.signal)
    return async () => { abort.abort(); await done }
  }
  async function drain() {
    while (await processOutboxBatch(settings)) {}
  }

  await suite.test('accepts during a broker outage and recovers multi-channel fan-out with two worker loops', async () => {
    let notification
    try {
      await compose('stop', 'rabbitmq')
      await waitFor(() => rabbitmqStatus() === 'unavailable', 'Broker disconnection went undetected.')
      notification = await submit([mail, sms, push, inbox], { priority: 'HIGH' })
      assert.equal(notification.status, 'ACCEPTED')
      const pending = await dispatches(notification.id)
      assert.equal(pending.length, 4)
      assert.ok(pending.every((row) => row.status === 'PENDING' && row.publishAttempts === 0))
    } finally {
      await startBroker()
    }
    const stops = [startLoop({ ...settings, batchSize: 1 }), startLoop({ ...settings, batchSize: 1 })]
    try {
      await ready()
      await waitFor(async () => (await dispatches(notification.id)).every((row) => row.status === 'PUBLISHED'), 'Fan-out stalled.')
    } finally {
      await Promise.all(stops.map((stop) => stop()))
    }
    reader = await amqp.connect(amqpUrl.href)
    reader.on('error', () => {})
    channel = await reader.createChannel()
    await drain()
    const current = await request('GET', '/' + notification.id)
    assert.equal(current.status, 'QUEUED')
    assert.ok(current.deliveries.every((delivery) => delivery.status === 'QUEUED' && delivery.acceptedAt === null))
    const rows = await dispatches(notification.id)
    assert.ok(rows.every((row) => row.publishAttempts === 1 && row.lastAttemptAt && row.publishedAt && !row.leaseToken))
    for (const name of ['email', 'sms', 'push', 'in_app']) {
      const queue = 'notify.' + name + '.high'
      const message = await read(queue)
      const payload = JSON.parse(message.content)
      assert.deepEqual(Object.keys(payload).sort(), [
        'applicationId', 'channel', 'deliveryId', 'dispatchGeneration', 'eventId', 'eventType', 'notificationId', 'priority',
      ])
      assert.equal(payload.notificationId, notification.id)
      assert.equal(payload.channel, name)
      assert.equal(payload.priority, 'high')
      assert.equal(await channel.get(queue), false)
    }
    assert.equal(JSON.parse((await read('notify.dashboard')).content).status, 'QUEUED')
  })

  await suite.test('an unroutable delivery backs off while its sibling publishes, then recovers', async () => {
    const queue = 'notify.email.normal'
    const route = 'delivery.email.normal'
    const notification = await submit([mail, sms])
    const deliveryId = notification.deliveries.find((delivery) => delivery.channel === 'EMAIL').id
    const [emailRow] = (await dispatches(notification.id)).filter((row) => row.deliveryId === deliveryId)
    await channel.unbindQueue(queue, 'notify.dispatch', route)
    try {
      await processOutboxBatch(settings)
      const failed = await event(emailRow.id)
      assert.equal(failed.status, 'PENDING')
      assert.equal(failed.lastErrorCode, 'UNROUTABLE')
      assert.equal(failed.publishAttempts, 1)
      assert.ok(failed.availableAt > failed.lastAttemptAt)
      assert.equal((await dispatches(notification.id)).find((row) => row.id !== failed.id).status, 'PUBLISHED')
      assert.equal(JSON.parse((await read('notify.sms.normal')).content).notificationId, notification.id)
    } finally {
      await channel.bindQueue(queue, 'notify.dispatch', route)
    }
    await waitFor(async () => {
      await processOutboxBatch(settings)
      return (await event(emailRow.id)).status === 'PUBLISHED'
    }, 'Outbox did not retry the unroutable delivery.')
    assert.equal((await event(emailRow.id)).publishAttempts, 2)
    assert.equal((await read(queue)).properties.messageId, emailRow.id)
    await drain()
  })

  await suite.test('expired leases are reclaimed once and a stale owner cannot publish or update', async () => {
    const notification = await submit()
    const [row] = await dispatches(notification.id)
    const claims = await Promise.all([claimEvents(settings), claimEvents(settings)])
    assert.deepEqual(claims.map((batch) => batch.length).sort(), [0, 1])
    const [stale] = claims.flat()
    await prisma.outboxEvent.update({ where: { id: row.id }, data: { leaseExpiresAt: new Date(0) } })
    const [replacement] = await claimEvents(settings)
    assert.notEqual(replacement.leaseToken, stale.leaseToken)
    await publishClaim(stale, settings)
    assert.equal((await event(row.id)).leaseToken, replacement.leaseToken)
    assert.equal(await channel.get('notify.email.normal'), false)
    await publishClaim(replacement, settings)
    assert.equal((await read('notify.email.normal')).properties.messageId, row.id)
    assert.equal((await event(row.id)).status, 'PUBLISHED')
    await drain()
  })

  await suite.test('a failed post-confirm database write leads to a duplicate with the same event ID', async () => {
    const notification = await submit()
    const [row] = await dispatches(notification.id)
    await prisma.$executeRaw`
      CREATE FUNCTION reject_test_confirmation() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'test confirmation failure'; END; $$
    `
    await prisma.$executeRaw`
      CREATE TRIGGER fail_confirmation BEFORE UPDATE ON notification_outbox
      FOR EACH ROW WHEN (NEW.status = 'PUBLISHED') EXECUTE FUNCTION reject_test_confirmation()
    `
    try {
      await assert.rejects(processOutboxBatch(settings), /test confirmation failure/)
      assert.equal((await event(row.id)).status, 'PROCESSING')
      assert.equal((await request('GET', '/' + notification.id)).status, 'ACCEPTED')
    } finally {
      await prisma.$executeRaw`DROP TRIGGER fail_confirmation ON notification_outbox`
    }
    const original = await read('notify.email.normal')
    await prisma.outboxEvent.update({ where: { id: row.id }, data: { leaseExpiresAt: new Date(0) } })
    await processOutboxBatch(settings)
    const duplicate = await read('notify.email.normal')
    assert.equal(original.properties.messageId, row.id)
    assert.equal(duplicate.properties.messageId, row.id)
    assert.notEqual(duplicate.properties.correlationId, original.properties.correlationId)
    assert.deepEqual(duplicate.content, original.content)
    assert.equal((await event(row.id)).publishAttempts, 2)
    await drain()
  })

  await suite.test('scheduled work waits until due and cancellation suppresses an already leased dispatch', async () => {
    const scheduledAt = new Date(Date.now() + 3000).toISOString()
    const scheduled = await submit([push], { scheduledAt, priority: 'LOW' })
    assert.equal(await processOutboxBatch(settings), 0)
    assert.equal(await channel.get('notify.push.low'), false)
    const cancelled = await submit()
    const [claim] = await claimEvents(settings)
    assert.equal(claim.notificationId, cancelled.id)
    await request('POST', '/' + cancelled.id + '/cancel')
    await publishClaim(claim, settings)
    assert.equal((await event(claim.id)).status, 'CANCELLED')
    assert.equal(await channel.get('notify.email.normal'), false)
    const [row] = await dispatches(scheduled.id)
    await waitFor(async () => {
      await processOutboxBatch(settings)
      return (await event(row.id)).status === 'PUBLISHED'
    }, 'The scheduled event did not publish.')
    assert.ok((await event(row.id)).publishedAt >= new Date(scheduledAt))
    assert.equal((await read('notify.push.low')).properties.messageId, row.id)
    await drain()
  })

  await suite.test('exhausted events remain stored with safe failure details', async () => {
    const notification = await submit([inbox], { priority: 'LOW' })
    const [row] = await dispatches(notification.id)
    await channel.unbindQueue('notify.in_app.low', 'notify.dispatch', 'delivery.in_app.low')
    try {
      await processOutboxBatch({ ...settings, maxAttempts: 1 })
      const failed = await event(row.id)
      assert.equal(failed.status, 'FAILED')
      assert.equal(failed.lastErrorCode, 'UNROUTABLE')
      assert.equal(failed.publishedAt, null)
      assert.equal(failed.leaseToken, null)
      assert.equal(await processOutboxBatch(settings), 0)
    } finally {
      await channel.bindQueue('notify.in_app.low', 'notify.dispatch', 'delivery.in_app.low')
    }
  })

  await suite.test('the polling worker reconnects after its temporary database becomes unavailable', async () => {
    const notification = await submit([sms], { priority: 'LOW' })
    const [pending] = await dispatches(notification.id)
    const quotedDatabase = '"' + database + '"'
    let stop
    try {
      try {
        await admin.query('ALTER DATABASE ' + quotedDatabase + ' ALLOW_CONNECTIONS false')
        await admin.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1', [database])
        await assert.rejects(processOutboxBatch(settings))
        stop = startLoop()
        await delay(500)
      } finally {
        await admin.query('ALTER DATABASE ' + quotedDatabase + ' ALLOW_CONNECTIONS true')
      }
      await waitFor(async () => (await event(pending.id)).status === 'PUBLISHED', 'Worker did not resume after the database outage.')
    } finally {
      await stop?.()
    }
    assert.equal((await read('notify.sms.low')).properties.messageId, pending.id)
    await drain()
  })

  await suite.test('shutdown drains an in-progress batch and leaves the next batch pending', async () => {
    const first = await submit()
    const next = await submit()
    const [inProgress] = await dispatches(first.id)
    const [waiting] = await dispatches(next.id)
    await prisma.$executeRaw`
      CREATE FUNCTION delay_test_confirmation() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN PERFORM pg_sleep(1); RETURN NEW; END; $$
    `
    await prisma.$executeRaw`
      CREATE TRIGGER delay_confirmation BEFORE UPDATE ON notification_outbox
      FOR EACH ROW WHEN (NEW.status = 'PUBLISHED') EXECUTE FUNCTION delay_test_confirmation()
    `
    const stop = startLoop({ ...settings, batchSize: 1 })
    try {
      await waitFor(async () => (await event(inProgress.id)).lastAttemptAt, 'Worker never began its batch.')
    } finally {
      await stop()
      await prisma.$executeRaw`DROP TRIGGER delay_confirmation ON notification_outbox`
    }
    assert.equal((await event(inProgress.id)).status, 'PUBLISHED')
    assert.equal((await event(waiting.id)).status, 'PENDING')
    assert.equal((await read('notify.email.normal')).properties.messageId, inProgress.id)
    assert.equal(await channel.get('notify.email.normal'), false)
  })
})
