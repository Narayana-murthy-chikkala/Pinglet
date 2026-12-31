const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const jwt = require('jsonwebtoken')
const bcrypt = require('bcrypt')
const app = require('../../src/app')
const { prisma, disconnectDatabase } = require('../../src/config/database')
const { hashRefreshToken, refreshCookieName } = require('../../src/utils/token')

test('authentication endpoints against PostgreSQL', async (suite) => {
  const server = app.listen(0, '127.0.0.1')
  await new Promise((resolve) => server.once('listening', resolve))
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/v1/auth`
  const email = `auth-${randomUUID()}@example.test`
  const password = 'Testing-login-and-refresh-123!'
  const origin = (process.env.CORS_ORIGINS || 'http://localhost:5173').split(',')[0]
  let userId
  let initialToken
  let initialExpiry

  function post(path, body, headers = {}) {
    return fetch(`${baseUrl}/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, ...headers },
      body: JSON.stringify(body),
    })
  }

  function refresh(token, headers = {}) {
    return post('refresh', {}, {
      Cookie: `${refreshCookieName}=${token}`,
      'X-NotifyHub-CSRF': '1',
      ...headers,
    })
  }

  function cookieToken(response) {
    return response.headers.get('set-cookie').split(';')[0].split('=')[1]
  }

  async function login(rememberMe = false) {
    const response = await post('login', { email: ` ${email.toUpperCase()} `, password, rememberMe })
    assert.equal(response.status, 200)
    return response
  }

  function getProfile(token) {
    return fetch(`${baseUrl}/me`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
  }

  function logout(token, headers = {}) {
    return post('logout', {}, {
      Cookie: `${refreshCookieName}=${token}`,
      'X-NotifyHub-CSRF': '1',
      ...headers,
    })
  }

  function signClaims(overrides = {}, options = {}) {
    const now = Math.floor(Date.now() / 1000)
    const claims = {
      sub: userId, role: 'USER', iss: process.env.JWT_ISSUER || 'notifyhub-api',
      aud: process.env.JWT_AUDIENCE || 'notifyhub-web', iat: now, exp: now + 60,
      jti: randomUUID(), ...overrides,
    }
    for (const key of Object.keys(claims)) {
      if (claims[key] === undefined) delete claims[key]
    }
    return jwt.sign(claims, process.env.JWT_ACCESS_SECRET, { algorithm: 'HS256', ...options })
  }

  try {
    await suite.test('registration remains functional and password hash is safe', async () => {
      const response = await post('register', { fullName: 'Token Test', email, password })
      assert.equal(response.status, 201)
      const body = await response.json()
      userId = body.user.id
      assert.equal(body.user.role, 'USER')
      assert.equal(body.user.passwordHash, undefined)
      const record = await prisma.user.findUnique({ where: { id: userId } })
      assert.equal(await bcrypt.compare(password, record.passwordHash), true)
      assert.equal((await post('register', { fullName: 'Duplicate', email, password })).status, 409)
    })

    await suite.test('login issues a signed short-lived JWT and hash-only refresh storage', async () => {
      const response = await login()
      const body = await response.json()
      const claims = jwt.verify(body.accessToken, process.env.JWT_ACCESS_SECRET, {
        algorithms: ['HS256'], issuer: process.env.JWT_ISSUER || 'notifyhub-api',
        audience: process.env.JWT_AUDIENCE || 'notifyhub-web',
      })
      assert.equal(claims.sub, userId)
      assert.equal(claims.role, 'USER')
      assert.equal(claims.exp - claims.iat, Number(process.env.ACCESS_TOKEN_TTL_SECONDS || 900))
      assert.ok(claims.jti)
      assert.equal(body.user.email, email)
      assert.equal(body.user.passwordHash, undefined)
      assert.equal(body.refreshToken, undefined)
      assert.equal(body.tokenHash, undefined)
      const cookie = response.headers.get('set-cookie')
      assert.match(cookie, /HttpOnly/)
      assert.match(cookie, /SameSite=Strict/)
      assert.match(cookie, /Path=\/api\/v1\/auth/)
      assert.equal(cookie.includes('Secure'), process.env.NODE_ENV === 'production')
      assert.equal(response.headers.get('cache-control'), 'no-store')
      assert.equal(response.headers.get('access-control-allow-origin'), origin)
      initialToken = cookieToken(response)
      const record = await prisma.refreshToken.findUnique({ where: { tokenHash: hashRefreshToken(initialToken) } })
      assert.ok(record)
      assert.notEqual(record.tokenHash, initialToken)
      initialExpiry = record.expiresAt
      const expectedDays = Number(process.env.REFRESH_TOKEN_TTL_DAYS || 7)
      assert.ok(Math.abs(record.expiresAt - Date.now() - expectedDays * 86400000) < 10000)
    })

    await suite.test('bad password, unknown email and inactive accounts have identical errors', async () => {
      const wrong = await post('login', { email, password: 'incorrect' })
      const unknown = await post('login', { email: `unknown-${email}`, password })
      await prisma.user.update({ where: { id: userId }, data: { isActive: false } })
      const inactive = await post('login', { email, password })
      await prisma.user.update({ where: { id: userId }, data: { isActive: true } })
      for (const response of [wrong, unknown, inactive]) assert.equal(response.status, 401)
      const expected = await wrong.json()
      assert.deepEqual(await unknown.json(), expected)
      assert.deepEqual(await inactive.json(), expected)
    })

    await suite.test('missing and invalid login input is rejected', async () => {
      for (const body of [{}, { email, password: '' }, { email: 'bad', password }, { email, password, rememberMe: 'yes' }]) {
        assert.equal((await post('login', body)).status, 400)
      }
    })

    await suite.test('refresh rotates atomically and preserves absolute session expiry', async () => {
      const response = await refresh(initialToken)
      assert.equal(response.status, 200)
      const replacement = cookieToken(response)
      assert.notEqual(replacement, initialToken)
      const previous = await prisma.refreshToken.findUnique({ where: { tokenHash: hashRefreshToken(initialToken) } })
      const current = await prisma.refreshToken.findUnique({ where: { tokenHash: hashRefreshToken(replacement) } })
      assert.ok(previous.revokedAt)
      assert.equal(current.revokedAt, null)
      assert.equal(current.expiresAt.getTime(), initialExpiry.getTime())
      assert.equal((await response.json()).user.id, userId)
    })

    await suite.test('remember me selects the longer session lifetime', async () => {
      const response = await login(true)
      const record = await prisma.refreshToken.findUnique({ where: { tokenHash: hashRefreshToken(cookieToken(response)) } })
      const days = Number(process.env.REMEMBERED_REFRESH_TOKEN_TTL_DAYS || 30)
      assert.ok(Math.abs(record.expiresAt - Date.now() - days * 86400000) < 10000)
    })

    await suite.test('missing, malformed and unknown refresh tokens fail and clear cookies', async () => {
      for (const token of ['', 'invalid', '0'.repeat(64)]) {
        const response = await refresh(token)
        assert.equal(response.status, 401)
        assert.match(response.headers.get('set-cookie'), /Expires=Thu, 01 Jan 1970/)
      }
    })

    await suite.test('expired refresh token fails', async () => {
      const token = cookieToken(await login())
      await prisma.refreshToken.update({ where: { tokenHash: hashRefreshToken(token) }, data: { expiresAt: new Date(Date.now() - 1000) } })
      assert.equal((await refresh(token)).status, 401)
    })

    await suite.test('revoked token replay revokes all user refresh sessions', async () => {
      assert.equal((await refresh(initialToken)).status, 401)
      assert.equal(await prisma.refreshToken.count({ where: { userId, revokedAt: null } }), 0)
    })

    await suite.test('concurrent refresh allows one rotation and treats the loser as replay', async () => {
      const token = cookieToken(await login())
      const responses = await Promise.all([refresh(token), refresh(token)])
      assert.deepEqual(responses.map((response) => response.status).sort(), [200, 401])
      assert.equal(await prisma.refreshToken.count({ where: { userId, revokedAt: null } }), 0)
      const winner = responses.find((response) => response.status === 200)
      assert.equal((await refresh(cookieToken(winner))).status, 401)
    })

    await suite.test('inactive user cannot refresh', async () => {
      const token = cookieToken(await login())
      await prisma.user.update({ where: { id: userId }, data: { isActive: false } })
      assert.equal((await refresh(token)).status, 401)
      await prisma.user.update({ where: { id: userId }, data: { isActive: true } })
    })

    await suite.test('CSRF header and exact allowed origin are required for refresh', async () => {
      const token = cookieToken(await login())
      assert.equal((await refresh(token, { Origin: 'https://untrusted.example' })).status, 403)
      assert.equal((await refresh(token, { 'X-NotifyHub-CSRF': '' })).status, 403)
      assert.equal((await refresh(token, { Origin: '' })).status, 403)
      assert.equal((await post('login', { email, password }, { Origin: 'https://untrusted.example' })).status, 403)
      assert.equal((await refresh(token)).status, 200)
    })

    await suite.test('protected profile returns only current non-sensitive user details', async () => {
      const session = await (await login()).json()
      const response = await getProfile(session.accessToken)
      assert.equal(response.status, 200)
      assert.equal(response.headers.get('cache-control'), 'no-store')
      const body = await response.json()
      assert.deepEqual(Object.keys(body.user).sort(), ['id', 'fullName', 'email', 'role', 'createdAt'].sort())
      assert.equal(body.user.id, userId)
      assert.equal(body.user.fullName, 'Token Test')
      assert.equal(body.user.email, email)
      assert.equal(body.user.role, 'USER')
      assert.ok(!Number.isNaN(Date.parse(body.user.createdAt)))
      await prisma.user.update({ where: { id: userId }, data: { fullName: 'Updated Token Test' } })
      const updated = await (await getProfile(session.accessToken)).json()
      assert.equal(updated.user.fullName, 'Updated Token Test')
    })

    await suite.test('missing, malformed and incorrectly signed access tokens return 401', async () => {
      for (const token of [undefined, 'invalid', `${signClaims()}.extra`, jwt.sign({ sub: userId }, 'wrong-secret')]) {
        const response = await getProfile(token)
        assert.equal(response.status, 401)
        assert.equal(response.headers.get('www-authenticate'), 'Bearer')
        assert.deepEqual(await response.json(), { error: { code: 'INVALID_ACCESS_TOKEN', message: 'A valid access token is required.' } })
      }
      const wrongScheme = await fetch(`${baseUrl}/me`, { headers: { Authorization: 'Basic example' } })
      assert.equal(wrongScheme.status, 401)
    })

    await suite.test('expired tokens and invalid claims or algorithm return 401', async () => {
      const now = Math.floor(Date.now() / 1000)
      const invalidTokens = [
        signClaims({ iat: now - 120, exp: now - 60 }),
        signClaims({ iss: 'unexpected-issuer' }),
        signClaims({ aud: 'unexpected-audience' }),
        signClaims({ sub: 'not-a-uuid' }),
        signClaims({ sub: randomUUID() }),
        signClaims({ exp: undefined }),
        signClaims({}, { noTimestamp: true }),
        signClaims({ jti: undefined }),
        signClaims({ role: undefined }),
        signClaims({ iat: now + 60, exp: now + 120 }),
        signClaims({ nbf: now + 60 }),
        signClaims({}, { algorithm: 'HS384' }),
      ]
      for (const token of invalidTokens) assert.equal((await getProfile(token)).status, 401)
    })

    await suite.test('protected routes reject inactive users', async () => {
      const session = await (await login()).json()
      await prisma.user.update({ where: { id: userId }, data: { isActive: false } })
      try {
        assert.equal((await getProfile(session.accessToken)).status, 401)
      } finally {
        await prisma.user.update({ where: { id: userId }, data: { isActive: true } })
      }
    })

    await suite.test('logout revokes the cookie session and clears matching cookie attributes', async () => {
      const response = await login()
      const token = cookieToken(response)
      const { accessToken } = await response.json()
      const otherSession = cookieToken(await login())
      const loggedOut = await logout(token)
      assert.equal(loggedOut.status, 204)
      assert.equal(await loggedOut.text(), '')
      const clearedCookie = loggedOut.headers.get('set-cookie')
      assert.match(clearedCookie, /Expires=Thu, 01 Jan 1970/)
      assert.match(clearedCookie, /Path=\/api\/v1\/auth/)
      assert.match(clearedCookie, /HttpOnly/)
      assert.match(clearedCookie, /SameSite=Strict/)
      assert.equal(clearedCookie.includes('Secure'), process.env.NODE_ENV === 'production')
      const record = await prisma.refreshToken.findUnique({ where: { tokenHash: hashRefreshToken(token) } })
      assert.ok(record.revokedAt)
      assert.equal((await logout(token)).status, 204)
      const repeated = await prisma.refreshToken.findUnique({ where: { tokenHash: hashRefreshToken(token) } })
      assert.equal(repeated.revokedAt.getTime(), record.revokedAt.getTime())
      const otherRecord = await prisma.refreshToken.findUnique({ where: { tokenHash: hashRefreshToken(otherSession) } })
      assert.equal(otherRecord.revokedAt, null)
      assert.equal((await getProfile(accessToken)).status, 200)
      assert.equal((await refresh(token)).status, 401)
    })

    await suite.test('logout works with expired access JWT and is safe for absent or invalid cookies', async () => {
      const token = cookieToken(await login())
      const expired = signClaims({ iat: 1, exp: 2 })
      assert.equal((await logout(token, { Authorization: `Bearer ${expired}` })).status, 204)
      assert.equal((await refresh(token)).status, 401)
      for (const value of ['', 'invalid', '0'.repeat(64)]) assert.equal((await logout(value)).status, 204)
      const noCookie = await post('logout', {}, { 'X-NotifyHub-CSRF': '1' })
      assert.equal(noCookie.status, 204)
      assert.match(noCookie.headers.get('set-cookie'), /Expires=Thu, 01 Jan 1970/)
    })

    await suite.test('logout enforces origin and CSRF checks before revoking sessions', async () => {
      const token = cookieToken(await login())
      for (const path of ['logout/', 'LOGOUT', 'refresh/', 'REFRESH']) {
        assert.equal((await post(path, {}, { Cookie: `${refreshCookieName}=${token}` })).status, 403)
      }
      assert.equal((await logout(token, { Origin: 'https://untrusted.example' })).status, 403)
      assert.equal((await logout(token, { Origin: '' })).status, 403)
      assert.equal((await logout(token, { 'X-NotifyHub-CSRF': '' })).status, 403)
      const record = await prisma.refreshToken.findUnique({ where: { tokenHash: hashRefreshToken(token) } })
      assert.equal(record.revokedAt, null)
      assert.equal((await logout(token)).status, 204)
    })
  } finally {
    await prisma.user.deleteMany({ where: { email } })
    assert.equal(await prisma.user.count({ where: { email } }), 0)
    if (userId) assert.equal(await prisma.refreshToken.count({ where: { userId } }), 0)
    await new Promise((resolve) => server.close(resolve))
    await disconnectDatabase()
  }
})
