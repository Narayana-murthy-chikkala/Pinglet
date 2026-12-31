const bcrypt = require('bcrypt')
const { prisma } = require('../config/database')
const {
  createAccessToken, createRefreshToken, hashRefreshToken, accessTokenSeconds,
  refreshTokenDays, rememberedTokenDays,
} = require('../utils/token')

const bcryptCost = 12

async function registerUser({ fullName, email, password }) {
  const existingUser = await prisma.user.findUnique({
    where: { email },
    select: { id: true },
  })

  if (existingUser) {
    const error = new Error('An account with this email address already exists.')
    error.status = 409
    error.code = 'EMAIL_ALREADY_REGISTERED'
    throw error
  }

  const passwordHash = await bcrypt.hash(password, bcryptCost)

  try {
    return await prisma.user.create({
      data: {
        fullName,
        email,
        passwordHash,
        role: 'USER',
      },
      select: {
        id: true,
        fullName: true,
        email: true,
        role: true,
        isActive: true,
        createdAt: true,
      },
    })
  } catch (error) {
    if (error.code === 'P2002') {
      const conflict = new Error('An account with this email address already exists.')
      conflict.status = 409
      conflict.code = 'EMAIL_ALREADY_REGISTERED'
      throw conflict
    }

    throw error
  }
}

const safeUserFields = {
  id: true, fullName: true, email: true, role: true, isActive: true, createdAt: true,
}
const dummyPasswordHash = bcrypt.hashSync('unused-credential-comparison', bcryptCost)

function authError(code, message) {
  const error = new Error(message)
  error.status = 401
  error.code = code
  return error
}

function tokenResponse(user, refreshToken, expiresAt) {
  return {
    body: { accessToken: createAccessToken(user), tokenType: 'Bearer', expiresIn: accessTokenSeconds, user },
    refreshToken,
    expiresAt,
  }
}

async function loginUser({ email, password, rememberMe }) {
  const account = await prisma.user.findUnique({ where: { email } })
  const passwordMatches = await bcrypt.compare(password, account?.passwordHash || dummyPasswordHash)
  if (!account || !passwordMatches || !account.isActive) {
    throw authError('INVALID_CREDENTIALS', 'Invalid email or password.')
  }

  const user = Object.fromEntries(Object.keys(safeUserFields).map((key) => [key, account[key]]))
  const refreshToken = createRefreshToken()
  const days = rememberMe ? rememberedTokenDays : refreshTokenDays
  const expiresAt = new Date(Date.now() + days * 86400000)
  const result = tokenResponse(user, refreshToken, expiresAt)
  await prisma.refreshToken.create({
    data: { userId: user.id, tokenHash: hashRefreshToken(refreshToken), expiresAt },
  })
  return result
}

async function refreshSession(rawToken) {
  if (typeof rawToken !== 'string' || !/^[a-f0-9]{64}$/.test(rawToken)) {
    throw authError('INVALID_REFRESH_TOKEN', 'Session is invalid or expired. Please sign in again.')
  }

  const tokenHash = hashRefreshToken(rawToken)
  const result = await prisma.$transaction(async (transaction) => {
    const token = await transaction.refreshToken.findUnique({ where: { tokenHash } })
    if (!token) return null

    // Serialize rotation and replay revocation for every session belonging to this user.
    await transaction.$queryRaw`SELECT id FROM users WHERE id = ${token.userId}::uuid FOR UPDATE`
    const current = await transaction.refreshToken.findUnique({ where: { tokenHash } })
    const user = await transaction.user.findUnique({ where: { id: token.userId }, select: safeUserFields })
    if (!current || !user) return null
    const now = new Date()
    if (current.revokedAt || !user.isActive) {
      await transaction.refreshToken.updateMany({
        where: { userId: token.userId, revokedAt: null }, data: { revokedAt: now },
      })
      return null
    }
    if (current.expiresAt <= now) return null

    const replacement = createRefreshToken()
    const response = tokenResponse(user, replacement, current.expiresAt)
    await transaction.refreshToken.update({ where: { id: current.id }, data: { revokedAt: now } })
    await transaction.refreshToken.create({
      data: { userId: user.id, tokenHash: hashRefreshToken(replacement), expiresAt: current.expiresAt },
    })
    return response
  })

  if (!result) throw authError('INVALID_REFRESH_TOKEN', 'Session is invalid or expired. Please sign in again.')
  return result
}

async function logoutSession(rawToken) {
  if (typeof rawToken !== 'string' || !/^[a-f0-9]{64}$/.test(rawToken)) return

  const tokenHash = hashRefreshToken(rawToken)
  await prisma.$transaction(async (transaction) => {
    const token = await transaction.refreshToken.findUnique({ where: { tokenHash } })
    if (!token) return

    await transaction.$queryRaw`SELECT id FROM users WHERE id = ${token.userId}::uuid FOR UPDATE`
    await transaction.refreshToken.updateMany({
      where: { id: token.id, revokedAt: null },
      data: { revokedAt: new Date() },
    })
  })
}

module.exports = { registerUser, loginUser, refreshSession, logoutSession }
