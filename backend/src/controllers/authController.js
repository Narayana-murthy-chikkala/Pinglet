const authService = require('../services/authService')
const { refreshCookieName, refreshCookieOptions } = require('../utils/token')

async function register(request, response) {
  const user = await authService.registerUser(request.body)
  return response.status(201).json({ user })
}

function sendSession(response, session) {
  response.set('Cache-Control', 'no-store')
  response.cookie(refreshCookieName, session.refreshToken, {
    ...refreshCookieOptions,
    expires: session.expiresAt,
    maxAge: Math.max(0, session.expiresAt.getTime() - Date.now()),
  })
  return response.status(200).json(session.body)
}

async function login(request, response) {
  return sendSession(response, await authService.loginUser(request.body))
}

async function refresh(request, response) {
  try {
    return sendSession(response, await authService.refreshSession(request.cookies[refreshCookieName]))
  } catch (error) {
    if (error.status === 401) response.clearCookie(refreshCookieName, refreshCookieOptions)
    throw error
  }
}

function me(request, response) {
  const { id, fullName, email, role, createdAt } = request.user
  return response.status(200).json({ user: { id, fullName, email, role, createdAt } })
}

async function logout(request, response) {
  await authService.logoutSession(request.cookies[refreshCookieName])
  response.clearCookie(refreshCookieName, refreshCookieOptions)
  return response.status(204).end()
}

module.exports = { register, login, refresh, me, logout }
