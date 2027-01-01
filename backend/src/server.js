const app = require('./app')
const { connectDatabase, disconnectDatabase } = require('./config/database')
const { startRabbitmq, stopRabbitmq } = require('./config/rabbitmq')

const port = Number(process.env.PORT || 3000)
let server
let isShuttingDown = false

async function startServer() {
  await connectDatabase()
  if (isShuttingDown) return
  startRabbitmq()
  server = app.listen(port, () => {
    console.log(`NotifyHub API listening on port ${port}.`)
  })
}

async function shutDown(signal) {
  if (isShuttingDown) return
  isShuttingDown = true
  console.log(`Received ${signal}; shutting down the API.`)

  if (server) {
    await new Promise((resolve) => server.close(resolve))
  }

  await Promise.all([stopRabbitmq(), disconnectDatabase()])
}

process.once('SIGINT', () => shutDown('SIGINT').catch(() => process.exit(1)))
process.once('SIGTERM', () => shutDown('SIGTERM').catch(() => process.exit(1)))

startServer().catch(() => {
  process.exitCode = 1
})
