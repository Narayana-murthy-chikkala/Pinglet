const apiKeyService = require('../services/apiKeyService')

async function create(request, response) {
  const { id } = response.locals.params
  const result = await apiKeyService.createApiKey(request.user.id, id, request.body)
  return response.status(201).json(result)
}

async function list(request, response) {
  const { id } = response.locals.params
  const result = await apiKeyService.listApiKeys(request.user.id, id, response.locals.query)
  return response.json(result)
}

async function get(request, response) {
  const { id, keyId } = response.locals.params
  const apiKey = await apiKeyService.getApiKey(request.user.id, id, keyId)
  return response.json({ apiKey })
}

async function revoke(request, response) {
  const { id, keyId } = response.locals.params
  const apiKey = await apiKeyService.revokeApiKey(request.user.id, id, keyId)
  return response.json({ apiKey })
}

module.exports = { create, list, get, revoke }
