const path = require('node:path')
const amqp = require('amqplib')
const dotenv = require('dotenv')
const { declareExchanges } = require('../queues/exchanges')
const { declareQueues } = require('../queues/queues')

dotenv.config({ path: [path.resolve(__dirname, '../../.env'), path.resolve(__dirname, '../../../.env')], quiet: true })

let options
let session
let connecting
let reconnectTimer
let retryDelay = 500

function brokerOptions() {
  const { RABBITMQ_URL, RABBITMQ_DEFAULT_USER, RABBITMQ_DEFAULT_PASS } = process.env
  if (RABBITMQ_URL) {
    const url = new URL(RABBITMQ_URL)
    if (!['amqp:', 'amqps:'].includes(url.protocol) || !url.hostname || !url.username || !url.password) {
      throw new Error('Invalid RabbitMQ URL.')
    }
    url.searchParams.set('heartbeat', '10')
    return url.href
  }
  if (!RABBITMQ_DEFAULT_USER || !RABBITMQ_DEFAULT_PASS) return null
  return { hostname: '127.0.0.1', port: 5672, username: RABBITMQ_DEFAULT_USER, password: RABBITMQ_DEFAULT_PASS, heartbeat: 10 }
}

function scheduleReconnect() {
  if (!options || session || connecting || reconnectTimer) return
  const delay = Math.round(retryDelay * (0.8 + Math.random() * 0.2))
  retryDelay = Math.min(retryDelay * 2, 30_000)
  console.warn('RabbitMQ reconnect scheduled in %d ms.', delay)
  reconnectTimer = setTimeout(() => {
    reconnectTimer = undefined
    connect()
  }, delay)
  reconnectTimer.unref()
}

function withDeadline(work, milliseconds, onTimeout) {
  let timer
  const deadline = new Promise((resolve) => {
    timer = setTimeout(() => { onTimeout(); resolve() }, milliseconds)
  })
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer))
}

function closeSession(current) {
  if (current.closing) return current.closing
  current.ready = false
  current.closing = withDeadline(current.connection.close(), 3000, () => current.abort.abort())
    .catch(() => current.abort.abort())
  return current.closing
}

function connect() {
  connecting = openSession().finally(() => {
    connecting = undefined
    scheduleReconnect()
  })
}

async function openSession() {
  const current = { abort: new AbortController(), ready: false, blocked: false }
  session = current
  const setupDeadline = setTimeout(() => current.abort.abort(), 10_000)
  try {
    current.connection = await amqp.connect(options, {
      signal: current.abort.signal, timeout: 5000, keepAlive: true,
      clientProperties: { connection_name: 'notifyhub-publisher' },
    })
    const connection = current.connection
    connection.on('error', () => console.warn('RabbitMQ connection error.'))
    connection.on('blocked', () => {
      current.blocked = true
      console.warn('RabbitMQ blocked publishing due to a resource alarm.')
    })
    connection.on('unblocked', () => {
      current.blocked = false
      console.info('RabbitMQ resumed publishing.')
    })
    connection.once('close', () => {
      current.ready = false
      if (session === current) session = undefined
      if (options && !current.closing) console.warn('RabbitMQ connection closed unexpectedly.')
      scheduleReconnect()
    })
    if (!options) return closeSession(current)

    const channel = await connection.createConfirmChannel()
    current.channel = channel
    channel.on('error', () => console.warn('RabbitMQ publisher channel error.'))
    channel.once('close', () => {
      current.channel = undefined
      if (current.ready && options) {
        current.ready = false
        setImmediate(() => {
          if (session !== current || !options) return
          console.warn('RabbitMQ publisher channel closed. Rebuilding the connection and topology.')
          void closeSession(current)
        })
      }
    })
    await declareExchanges(channel)
    await declareQueues(channel)
    if (!options) return closeSession(current)
    if (session !== current) return
    if (!current.channel) throw new Error('RabbitMQ publisher channel closed during setup.')
    retryDelay = 500
    current.ready = true
    console.info('RabbitMQ publisher ready. Exchanges and queues declared.')
  } catch {
    if (options) console.warn('RabbitMQ connection or topology setup failed. Check broker availability and configuration.')
    if (current.connection && session === current) await closeSession(current)
    if (session === current) session = undefined
  } finally {
    clearTimeout(setupDeadline)
  }
}

function startRabbitmq() {
  if (options) return
  try {
    options = brokerOptions()
  } catch {
    console.warn('RabbitMQ configuration is invalid. Publishing is disabled.')
    return
  }
  if (!options) {
    console.info('RabbitMQ is unconfigured. Publishing is disabled.')
    return
  }
  retryDelay = 500
  connect()
}

function rabbitmqStatus() {
  if (!options) return 'disabled'
  if (!session?.ready) return 'unavailable'
  return session.blocked ? 'blocked' : 'ready'
}

function getPublisherChannel() {
  const status = rabbitmqStatus()
  if (status === 'ready') return session.channel
  const code = status === 'blocked' ? 'BROKER_BACKPRESSURE' : 'BROKER_UNAVAILABLE'
  throw Object.assign(new Error('RabbitMQ publishing is unavailable.'), { code })
}

function recyclePublisherChannel(channel) {
  if (session?.channel === channel) void closeSession(session)
}

async function stopRabbitmq() {
  options = undefined
  clearTimeout(reconnectTimer)
  reconnectTimer = undefined
  if (connecting) await connecting
  const current = session
  if (!current) return
  if (current.ready && !current.blocked) {
    await withDeadline(current.channel.waitForConfirms().catch(() => {}), 5000, () => {})
  }
  await closeSession(current)
  console.info('RabbitMQ connection closed.')
}

module.exports = { startRabbitmq, stopRabbitmq, rabbitmqStatus, getPublisherChannel, recyclePublisherChannel }
