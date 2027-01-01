const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const { setTimeout: delay } = require('node:timers/promises')
const path = require('node:path')
const amqp = require('amqplib')
const { startRabbitmq, stopRabbitmq, rabbitmqStatus, getPublisherChannel } = require('../../src/config/rabbitmq')
const { publishNotificationEvent } = require('../../src/queues/publisher')
const { channels, priorities } = require('../../src/queues/queues')

const compose = (...args) => promisify(execFile)('docker', ['compose', ...args], {
  cwd: path.resolve(__dirname, '../../..'), timeout: 90_000,
})

async function waitFor(check, message) {
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    const result = await check()
    if (result) return result
    await delay(100)
  }
  assert.fail(message)
}

test('RabbitMQ confirms and recovery on a disposable virtual host', {
  skip: process.env.RUN_RABBITMQ_TESTS !== '1',
}, async (suite) => {
  const user = process.env.RABBITMQ_DEFAULT_USER
  const password = process.env.RABBITMQ_DEFAULT_PASS
  assert.ok(user && password, 'Configure the local broker credentials.')
  const vhost = 'notifyhub-test-' + randomUUID()
  const auth = 'Basic ' + Buffer.from(user + ':' + password).toString('base64')
  async function management(endpoint, method = 'GET', body) {
    const response = await fetch('http://127.0.0.1:15672' + endpoint, {
      method, headers: { Authorization: auth, 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
    })
    assert.ok(response.ok, 'Management endpoint ' + endpoint + ' returned ' + response.status)
    return response
  }

  assert.match(await (await management('/')).text(), /RabbitMQ Management/i)
  const vhostPath = '/api/vhosts/' + vhost
  await management(vhostPath, 'PUT', {})
  let reader
  const originalUrl = process.env.RABBITMQ_URL
  suite.after(async () => {
    try {
      await stopRabbitmq()
      if (reader) await reader.close()
    } finally {
      if (originalUrl === undefined) delete process.env.RABBITMQ_URL
      else process.env.RABBITMQ_URL = originalUrl
      await management(vhostPath, 'DELETE')
    }
  })
  await management('/api/permissions/' + vhost + '/' + encodeURIComponent(user), 'PUT', {
    configure: '.*', write: '.*', read: '.*',
  })
  const url = new URL('amqp://127.0.0.1:5672/' + vhost)
  url.username = user
  url.password = password
  async function openReader() {
    reader = await amqp.connect(url.href)
    reader.on('error', () => {})
    const channel = await reader.createChannel()
    channel.on('error', () => {})
    return channel
  }
  process.env.RABBITMQ_URL = url.href
  startRabbitmq()
  const ready = () => waitFor(() => rabbitmqStatus() === 'ready', 'Publisher did not become ready.')
  await ready()
  let channel = await openReader()

  const applicationId = randomUUID()
  const notificationId = randomUUID()
  const makeDispatch = (channel, priority) => ({
    eventId: randomUUID(), eventType: 'DISPATCH', applicationId, notificationId,
    deliveryId: randomUUID(), dispatchGeneration: 1, channel, priority,
  })
  const events = channels.flatMap((channel) => priorities.map((priority) => makeDispatch(channel, priority)))
  const queueFor = (event) => 'notify.' + event.channel + '.' + event.priority
  async function take(queue, event) {
    const message = await waitFor(() => channel.get(queue), 'Expected a message in ' + queue)
    assert.equal(message.properties.messageId, event.eventId)
    assert.equal(message.properties.deliveryMode, 2)
    assert.deepEqual(JSON.parse(message.content), event)
    channel.ack(message)
  }

  await suite.test('all exchanges, durable queues and bindings are installed', async () => {
    const exchanges = await (await management('/api/exchanges/' + vhost)).json()
    for (const [name, type] of [
      ['notify.dispatch', 'direct'], ['notify.events', 'topic'], ['notify.dead', 'direct'],
    ]) {
      const found = exchanges.find((exchange) => exchange.name === name)
      assert.equal(found?.type, type)
      assert.equal(found.durable, true)
    }
    const queues = await (await management('/api/queues/' + vhost)).json()
    const expected = [...events.map(queueFor), ...channels.map((name) => 'notify.' + name + '.dead'), 'notify.dashboard']
    assert.deepEqual(queues.map((queue) => queue.name).sort(), expected.sort())
    assert.ok(queues.every((queue) => queue.durable && queue.type === 'quorum'))
    const bindings = await (await management('/api/bindings/' + vhost)).json()
    for (const event of events) {
      assert.ok(bindings.some((binding) => binding.destination === queueFor(event) &&
        binding.source === 'notify.dispatch' && binding.routing_key === 'delivery.' + event.channel + '.' + event.priority))
    }
  })

  await suite.test('mandatory publishing rejects unroutable and unsafe events', async () => {
    const event = makeDispatch('email', 'high')
    await assert.rejects(publishNotificationEvent({ ...event, recipient: 'private@example.test' }), { code: 'INVALID_EVENT' })
    await channel.unbindQueue(queueFor(event), 'notify.dispatch', 'delivery.email.high')
    await assert.rejects(publishNotificationEvent(event), { code: 'UNROUTABLE' })
    const previous = getPublisherChannel()
    await previous.close()
    await waitFor(() => rabbitmqStatus() === 'ready' && getPublisherChannel() !== previous, 'Channel did not recover.')
    assert.deepEqual(await publishNotificationEvent(event), { messageId: event.eventId })
    await take(queueFor(event), event)
  })

  await suite.test('confirms persistent dispatch, status and dead-letter messages', async () => {
    for (const event of events) {
      assert.deepEqual(await publishNotificationEvent(event), { messageId: event.eventId })
    }
    const status = { applicationId, notificationId, eventId: randomUUID(), eventType: 'STATUS_CHANGED', version: 2, status: 'CANCELLED' }
    const { priority, ...dispatch } = makeDispatch('sms', 'normal')
    const dead = { ...dispatch, eventType: 'DEAD_LETTER' }
    await publishNotificationEvent(status)
    await publishNotificationEvent(dead)
    await take('notify.dashboard', status)
    await take('notify.sms.dead', dead)
  })

  await suite.test('broker restart recovers the publisher and preserves queues and persistent messages', async () => {
    await reader.close()
    reader = undefined
    const previous = getPublisherChannel()
    try {
      await compose('stop', 'rabbitmq')
      await waitFor(() => rabbitmqStatus() === 'unavailable', 'Broker loss was not detected.')
      await assert.rejects(publishNotificationEvent(makeDispatch('email', 'low')), { code: 'BROKER_UNAVAILABLE' })
    } finally {
      await compose('up', '-d', '--wait', '--wait-timeout', '60', 'rabbitmq')
    }
    await ready()
    assert.notEqual(getPublisherChannel(), previous)
    channel = await openReader()
    for (const event of events) await take(queueFor(event), event)
  })

  await suite.test('in-flight publishing is bounded and shutdown drains confirmations without reconnecting', async () => {
    const burst = Array.from({ length: 80 }, () => publishNotificationEvent(makeDispatch('push', 'low')))
    const results = await Promise.allSettled(burst)
    assert.ok(results.some((result) => result.status === 'fulfilled'))
    const rejected = results.filter((result) => result.status === 'rejected')
    assert.ok(rejected.length >= 16)
    assert.ok(rejected.every((result) => result.reason.code === 'BROKER_BACKPRESSURE'))
    const confirmed = publishNotificationEvent(makeDispatch('in_app', 'normal'))
    await Promise.all([confirmed, stopRabbitmq()])
    assert.equal(rabbitmqStatus(), 'disabled')
    await assert.rejects(publishNotificationEvent(makeDispatch('email', 'high')), { code: 'BROKER_UNAVAILABLE' })
    const connections = await (await management('/api/connections')).json()
    assert.ok(!connections.some((connection) => connection.vhost === vhost &&
      connection.client_properties?.connection_name === 'notifyhub-publisher'))
  })
})
