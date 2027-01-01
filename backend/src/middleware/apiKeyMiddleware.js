const { getApiKeyEnvironment, hashApiKey } = require('../utils/apiKey')
const { authenticateApiKey } = require('../services/apiKeyService')

function invalidApiKey(response) {
  return response.status(401).json({
    error: { code: 'INVALID_API_KEY', message: 'A valid API key is required.' },
  })
}

async function apiKeyMiddleware(request, response, next) {
  const key = request.get('X-API-Key')
  const environment = getApiKeyEnvironment(key)
  if (!environment) return invalidApiKey(response)

  const context = await authenticateApiKey(hashApiKey(key), environment)
  if (!context) return invalidApiKey(response)

  const { keyId, ...application } = context
  request.application = application
  request.apiKey = { id: keyId }
  return next()
}

module.exports = apiKeyMiddleware
