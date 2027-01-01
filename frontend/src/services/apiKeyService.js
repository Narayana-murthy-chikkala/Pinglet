import api from './api.js'

function collection(applicationId) {
  return '/applications/' + applicationId + '/api-keys'
}

function metadata({ id, applicationId, name, maskedKey, status, createdAt, expiresAt, lastUsedAt, revokedAt }) {
  return { id, applicationId, name, maskedKey, status, createdAt, expiresAt, lastUsedAt, revokedAt }
}

export function apiKeyError(error) {
  const apiError = error.response?.data?.error
  switch (apiError?.code) {
    case 'APPLICATION_INACTIVE':
      return 'Activate the application before generating an API key.'
    case 'API_KEY_EXPIRATION_IN_PAST':
      return 'Choose an expiration in the future.'
    case 'APPLICATION_NOT_FOUND':
      return 'This application is no longer available.'
    case 'API_KEY_NOT_FOUND':
      return 'This API key is no longer available.'
    case 'INVALID_ACCESS_TOKEN':
      return 'Sign in again to manage API keys.'
    case 'VALIDATION_ERROR':
      return 'Check the supplied values and try again.'
    default:
      return error.request && !error.response
        ? 'Unable to reach NotifyHub. Please try again.'
        : 'The API key request could not be completed. Please try again.'
  }
}

export default {
  async list(applicationId, params, signal) {
    const { data: { apiKeys, pagination } } = await api.get(collection(applicationId), { params, signal })
    return {
      apiKeys: apiKeys.map(metadata),
      pagination: {
        page: pagination.page, limit: pagination.limit, total: pagination.total, totalPages: pagination.totalPages,
      },
    }
  },
  async get(applicationId, keyId, signal) {
    const { data } = await api.get(collection(applicationId) + '/' + keyId, { signal })
    return metadata(data.apiKey)
  },
  async create(applicationId, values, signal) {
    const { data } = await api.post(collection(applicationId), values, { signal })
    return data
  },
  async revoke(applicationId, keyId, signal) {
    const { data } = await api.patch(collection(applicationId) + '/' + keyId + '/revoke', null, { signal })
    return metadata(data.apiKey)
  },
}
