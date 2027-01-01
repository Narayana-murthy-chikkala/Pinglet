const { randomUUID } = require('node:crypto')
const { z } = require('zod')
const { NotificationStatus } = require('@prisma/client')
const { getPublisherChannel, recyclePublisherChannel } = require('../config/rabbitmq')
const { exchanges } = require('./exchanges')
const { channels, priorities, statusRoute } = require('./queues')

const base = { eventId: z.uuid(), notificationId: z.uuid(), applicationId: z.uuid() }
const version = z.number().int().positive()
const delivery = {
  ...base, deliveryId: z.uuid(), dispatchGeneration: version, channel: z.enum(channels),
}
const eventSchema = z.discriminatedUnion('eventType', [
  z.strictObject({ ...delivery, eventType: z.literal('DISPATCH'), priority: z.enum(priorities) }),
  z.strictObject({ ...base, eventType: z.literal('STATUS_CHANGED'), version, status: z.enum(NotificationStatus) }),
  z.strictObject({ ...delivery, eventType: z.literal('DEAD_LETTER') }),
])

const publisherStates = new WeakMap()
const maxPending = 64
const confirmTimeout = 15_000

function publishError(code, message) {
  return Object.assign(new Error(message), { code })
}

function publisherState(channel) {
  let state = publisherStates.get(channel)
  if (state) return state
  state = { pending: new Map(), bufferFull: false }
  publisherStates.set(channel, state)
  channel.on('drain', () => { state.bufferFull = false })
  channel.on('return', (message) => {
    const entry = state.pending.get(message.properties.correlationId)
    if (entry) entry.returned = true
  })
  channel.once('close', () => {
    for (const entry of state.pending.values()) {
      entry.finish(publishError('BROKER_UNAVAILABLE', 'Publisher channel closed before confirmation.'))
    }
  })
  return state
}

function publishConfirmed(channel, exchange, routingKey, event) {
  const state = publisherState(channel)
  if (state.bufferFull || state.pending.size >= maxPending) {
    throw publishError('BROKER_BACKPRESSURE', 'Publisher capacity is temporarily exhausted.')
  }
  const correlationId = randomUUID()
  const content = Buffer.from(JSON.stringify(event))
  return new Promise((resolve, reject) => {
    const entry = {
      returned: false,
      finish(error) {
        if (!state.pending.delete(correlationId)) return
        clearTimeout(timer)
        if (error) reject(error)
        else resolve({ messageId: event.eventId })
      },
    }
    const timer = setTimeout(() => {
      entry.finish(publishError('PUBLISH_TIMEOUT', 'RabbitMQ did not confirm the publish in time.'))
      recyclePublisherChannel(channel)
    }, confirmTimeout)
    state.pending.set(correlationId, entry)
    try {
      state.bufferFull = !channel.publish(exchange, routingKey, content, {
        mandatory: true,
        persistent: true,
        messageId: event.eventId,
        correlationId,
        type: event.eventType,
        contentType: 'application/json',
      }, (error) => {
        // RabbitMQ returns a mandatory unroutable message before confirming it.
        if (entry.returned) entry.finish(publishError('UNROUTABLE', 'RabbitMQ found no matching queue.'))
        else if (error) entry.finish(publishError('PUBLISH_UNCONFIRMED', 'RabbitMQ did not confirm the publish.'))
        else entry.finish()
      })
    } catch {
      entry.finish(publishError('PUBLISH_FAILED', 'RabbitMQ could not publish the message.'))
      recyclePublisherChannel(channel)
    }
  })
}

async function publishNotificationEvent(input) {
  const { success, data: event } = eventSchema.safeParse(input)
  if (!success) throw publishError('INVALID_EVENT', 'Invalid notification event.')
  const channel = getPublisherChannel()
  if (event.eventType === 'STATUS_CHANGED') {
    return publishConfirmed(channel, exchanges.events, statusRoute, event)
  }
  if (event.eventType === 'DEAD_LETTER') {
    return publishConfirmed(channel, exchanges.dead, 'dead.' + event.channel, event)
  }
  return publishConfirmed(channel, exchanges.dispatch, 'delivery.' + event.channel + '.' + event.priority, event)
}

module.exports = { publishNotificationEvent }
