import api, { authenticationError } from './api.js'

export function applicationError(error) {
  return { ...authenticationError(error), code: error.response?.data?.error?.code ?? null }
}

export default {
  async list(params, signal) {
    const { data } = await api.get('/applications', { params, signal })
    return data
  },
  async get(id, signal) {
    const { data } = await api.get('/applications/' + id, { signal })
    return data.application
  },
  async create(values) {
    const { data } = await api.post('/applications', values)
    return data.application
  },
  async update(id, values) {
    const { data } = await api.patch('/applications/' + id, values)
    return data.application
  },
  async setStatus(id, isActive) {
    const { data } = await api.patch('/applications/' + id + '/status', { isActive })
    return data.application
  },
}
