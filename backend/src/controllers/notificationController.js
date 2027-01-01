const service = require('../services/notificationService')

async function submit(request, response) {
  const { notification, replayed } = await service.submit(
    request.application, response.locals.headers['idempotency-key'], request.body,
  )
  response.location('/api/v1/notifications/' + notification.id)
  if (replayed) response.set('Idempotency-Replayed', 'true')
  return response.status(replayed ? 200 : 202).json({ notification })
}

async function list(request, response) {
  return response.json(await service.list(request.application.id, response.locals.query))
}

async function get(request, response) {
  const notification = await service.get(request.application.id, response.locals.params.id)
  return response.json({ notification })
}

async function cancel(request, response) {
  const notification = await service.cancel(request.application.id, response.locals.params.id)
  return response.json({ notification })
}

module.exports = { submit, list, get, cancel }
