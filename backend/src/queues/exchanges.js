const exchanges = {
  dispatch: 'notify.dispatch',
  events: 'notify.events',
  dead: 'notify.dead',
}

async function declareExchanges(channel) {
  await channel.assertExchange(exchanges.dispatch, 'direct', { durable: true })
  await channel.assertExchange(exchanges.events, 'topic', { durable: true })
  await channel.assertExchange(exchanges.dead, 'direct', { durable: true })
}

module.exports = { exchanges, declareExchanges }
