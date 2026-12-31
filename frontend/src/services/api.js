import axios from 'axios'

const options = {
  baseURL: import.meta.env?.VITE_API_BASE_URL || 'http://localhost:3000/api/v1',
  withCredentials: true,
  timeout: 15000,
}

export const authHttp = axios.create(options)
const api = axios.create(options)
let auth
let refreshPromise
let sessionVersion = 0
let loggingOut = false
let operations = Promise.resolve()

export function configureAuth(callbacks) {
  auth = callbacks
}

function serialize(operation) {
  const result = operations.then(operation)
  operations = result.catch(() => {})
  return result
}

function sessionChanged() {
  return new Error('The authentication session has changed.')
}

export function loginSession(credentials) {
  const version = ++sessionVersion
  return serialize(async () => {
    if (loggingOut || version !== sessionVersion) throw sessionChanged()
    const { data } = await authHttp.post('/auth/login', credentials)
    if (loggingOut || version !== sessionVersion) throw sessionChanged()
    auth.onSession(data)
    return data
  })
}

export function refreshSession() {
  if (loggingOut) return Promise.reject(sessionChanged())
  if (refreshPromise) return refreshPromise
  const version = sessionVersion
  refreshPromise = serialize(async () => {
    if (loggingOut || version !== sessionVersion) throw sessionChanged()
    try {
      const { data } = await authHttp.post('/auth/refresh', {}, { headers: { 'X-NotifyHub-CSRF': '1' } })
      if (loggingOut || version !== sessionVersion) throw sessionChanged()
      auth.onSession(data)
      return data
    } catch (error) {
      if (version === sessionVersion) auth.onClear()
      throw error
    }
  }).finally(() => { refreshPromise = undefined })
  return refreshPromise
}

export function logoutSession() {
  loggingOut = true
  sessionVersion += 1
  auth.onClear()
  return serialize(() => authHttp.post('/auth/logout', {}, { headers: { 'X-NotifyHub-CSRF': '1' } }))
    .finally(() => { loggingOut = false })
}

api.interceptors.request.use((config) => {
  config.sessionVersion ??= sessionVersion
  const accessToken = auth?.getAccessToken()
  if (accessToken) config.headers.Authorization = `Bearer ${accessToken}`
  else delete config.headers.Authorization
  return config
})

api.interceptors.response.use((response) => response, async (error) => {
  const config = error.config
  if (error.response?.status !== 401 || !config || !config.headers.Authorization || loggingOut || config.sessionVersion !== sessionVersion) throw error
  if (config.retried) {
    auth.onClear()
    throw error
  }
  config.retried = true
  const currentToken = auth.getAccessToken()
  if (!currentToken) throw error
  // A late 401 may belong to the token that another request has already refreshed.
  if (config.headers.Authorization === `Bearer ${currentToken}`) await refreshSession()
  if (loggingOut || config.sessionVersion !== sessionVersion || !auth.getAccessToken()) throw sessionChanged()
  return api(config)
})

export function authenticationError(error) {
  return {
    message: error.response?.data?.error?.message || (error.request ? 'Unable to reach NotifyHub. Please try again.' : error.message || 'Something went wrong. Please try again.'),
    fields: Object.fromEntries((error.response?.data?.error?.details || []).map(({ field, message }) => [field, message])),
  }
}

export default api
