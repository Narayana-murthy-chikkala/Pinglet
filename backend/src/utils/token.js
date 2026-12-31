const { randomBytes, randomUUID, createHash } = require('node:crypto')
const jwt = require('jsonwebtoken')
const { z } = require('zod')

const jwtSecret = process.env.JWT_ACCESS_SECRET
if (!jwtSecret || Buffer.byteLength(jwtSecret) < 32) {
  throw new Error('JWT_ACCESS_SECRET must contain at least 32 bytes.')
}

function positiveInteger(name, fallback) {
  const value = Number(process.env[name] || fallback)
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`${name} must be a positive integer.`)
  return value
}

const accessTokenSeconds = positiveInteger('ACCESS_TOKEN_TTL_SECONDS', 900)
const refreshTokenDays = positiveInteger('REFRESH_TOKEN_TTL_DAYS', 7)
const rememberedTokenDays = positiveInteger('REMEMBERED_REFRESH_TOKEN_TTL_DAYS', 30)
const refreshCookieName = 'notifyhub_refresh'
const refreshCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'strict',
  path: '/api/v1/auth',
}

const accessTokenClaims = z.object({
  sub: z.string().uuid(),
  role: z.enum(['USER', 'ADMIN']),
  iat: z.number().int().nonnegative(),
  exp: z.number().int().positive(),
  jti: z.string().uuid(),
})

function verifyAccessToken(token) {
  const claims = jwt.verify(token, jwtSecret, {
    algorithms: ['HS256'],
    issuer: process.env.JWT_ISSUER || 'notifyhub-api',
    audience: process.env.JWT_AUDIENCE || 'notifyhub-web',
  })
  const result = accessTokenClaims.safeParse(claims)
  if (!result.success || result.data.exp <= result.data.iat || result.data.iat > Math.floor(Date.now() / 1000)) {
    throw new jwt.JsonWebTokenError('Invalid access token claims.')
  }
  return result.data
}

function createAccessToken(user) {
  return jwt.sign({ role: user.role }, jwtSecret, {
    algorithm: 'HS256',
    subject: user.id,
    issuer: process.env.JWT_ISSUER || 'notifyhub-api',
    audience: process.env.JWT_AUDIENCE || 'notifyhub-web',
    expiresIn: accessTokenSeconds,
    jwtid: randomUUID(),
  })
}

function createRefreshToken() {
  return randomBytes(32).toString('hex')
}

function hashRefreshToken(token) {
  return createHash('sha256').update(token).digest('hex')
}

module.exports = {
  createAccessToken, verifyAccessToken, createRefreshToken, hashRefreshToken, accessTokenSeconds,
  refreshTokenDays, rememberedTokenDays, refreshCookieName, refreshCookieOptions,
}
