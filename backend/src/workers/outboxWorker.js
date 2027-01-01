const { setTimeout: sleep } = require('node:timers/promises')
const { disconnectDatabase } = require('../config/database')
const { startRabbitmq, stopRabbitmq, rabbitmqStatus } = require('../config/rabbitmq')
const { processOutboxBatch, retryDelay } = require('../services/outboxService')

function positiveInteger(name, fallback, min, max) {
  const raw = process.env[name]
  if (raw === undefined) return fallback
  const value = Number(raw)
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(name + ' must be an integer between ' + min + ' and ' + max + '.')
  }
  return value
}

function workerSettings() {
  const pollMs = positiveInteger('OUTBOX_POLL_INTERVAL_MS', 500, 50, 60_000)
  const retryBaseMs = positiveInteger('OUTBOX_RETRY_BASE_MS', 1000, 50, 60_000)
  return {
    batchSize: positiveInteger('OUTBOX_BATCH_SIZE', 16, 1, 64),
    leaseMs: positiveInteger('OUTBOX_LEASE_MS', 45_000, 30_000, 600_000),
    pollMs,
    idleMaxMs: positiveInteger('OUTBOX_IDLE_MAX_MS', Math.max(5000, pollMs), pollMs, 300_000),
    retryBaseMs,
    retryMaxMs: positiveInteger('OUTBOX_RETRY_MAX_MS', 60_000, retryBaseMs, 3_600_000),
    maxAttempts: positiveInteger('OUTBOX_MAX_ATTEMPTS', 20, 1, 100),
  }
}

async function runOutboxWorker(settings, signal) {
  let idleDelay = settings.pollMs
  let databaseFailures = 0
  while (!signal.aborted) {
    let delay = idleDelay
    if (rabbitmqStatus() === 'ready') {
      try {
        const count = await processOutboxBatch(settings, signal)
        if (databaseFailures) console.info('Outbox database operations recovered.')
        databaseFailures = 0
        idleDelay = count ? settings.pollMs : Math.min(idleDelay * 2, settings.idleMaxMs)
        if (count === settings.batchSize) continue
        if (count) delay = settings.pollMs
      } catch {
        databaseFailures += 1
        delay = retryDelay(databaseFailures, settings)
        console.warn('Outbox database operation failed. Retrying in %d ms.', delay)
      }
    } else {
      idleDelay = Math.min(idleDelay * 2, settings.idleMaxMs)
    }
    try {
      await sleep(delay, undefined, { signal })
    } catch (error) {
      if (error.name !== 'AbortError') throw error
    }
  }
}

async function main() {
  let settings
  try {
    settings = workerSettings()
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
    return
  }
  const controller = new AbortController()
  let shutdownDeadline
  function shutDown() {
    if (controller.signal.aborted) return
    console.info('Outbox worker draining its current batch.')
    controller.abort()
    shutdownDeadline = setTimeout(() => {
      console.error('Outbox worker shutdown timed out. Unfinished leases will expire.')
      process.exit(1)
    }, 30_000)
  }
  process.on('SIGTERM', shutDown)
  process.on('SIGINT', shutDown)
  try {
    startRabbitmq()
    if (rabbitmqStatus() === 'disabled') {
      console.error('Outbox worker requires valid RabbitMQ settings.')
      process.exitCode = 1
      return
    }
    console.info('Outbox worker started with a batch size of %d.', settings.batchSize)
    await runOutboxWorker(settings, controller.signal)
  } finally {
    try {
      await Promise.all([stopRabbitmq(), disconnectDatabase()])
    } finally {
      clearTimeout(shutdownDeadline)
      process.off('SIGTERM', shutDown)
      process.off('SIGINT', shutDown)
    }
  }
}

if (require.main === module) {
  main().catch(() => {
    console.error('Outbox worker stopped unexpectedly.')
    process.exitCode = 1
  })
}

module.exports = { runOutboxWorker }
