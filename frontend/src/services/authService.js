import api, { authHttp, loginSession, refreshSession, logoutSession } from './api.js'

export default {
  async register({ fullName, email, password }) {
    const { data } = await authHttp.post('/auth/register', { fullName, email, password })
    return data
  },
  login: loginSession,
  refresh: refreshSession,
  logout: logoutSession,
  async me() {
    const { data } = await api.get('/auth/me')
    return data.user
  },
}
