const { exchanges } = require('./exchanges')

const channels = ['email', 'sms', 'push', 'in_app']
const priorities = ['high', 'normal', 'low']
const statusRoute = 'notification.changed'

async function declareQueues(channel) {
  async function bind(name, exchange, key) {
    await channel.assertQueue(name, { durable: true, arguments: { 'x-queue-type': 'quorum' } })
    await channel.bindQueue(name, exchange, key)
  }

  for (const name of channels) {
    for (const priority of priorities) {
      await bind('notify.' + name + '.' + priority, exchanges.dispatch, 'delivery.' + name + '.' + priority)
    }
    await bind('notify.' + name + '.dead', exchanges.dead, 'dead.' + name)
  }
  await bind('notify.dashboard', exchanges.events, statusRoute)
}

module.exports = { channels, priorities, statusRoute, declareQueues }
