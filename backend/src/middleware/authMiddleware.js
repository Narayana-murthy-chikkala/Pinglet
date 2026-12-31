const { prisma } = require('../config/database')
const { verifyAccessToken } = require('../utils/token')

function unauthorized() {
  const error = new Error('A valid access token is required.')
  error.status = 401
  error.code = 'INVALID_ACCESS_TOKEN'
  return error
}

async function authMiddleware(request, response, next) {
  const authorization = request.get('Authorization')
  const bearer = typeof authorization === 'string' && /^Bearer ([^\s]+)$/i.exec(authorization)
  if (!bearer) return next(unauthorized())

  let claims
  try {
    claims = verifyAccessToken(bearer[1])
  } catch {
    return next(unauthorized())
  }

  const user = await prisma.user.findUnique({
    where: { id: claims.sub },
    select: { id: true, fullName: true, email: true, role: true, isActive: true, createdAt: true },
  })
  if (!user || !user.isActive) return next(unauthorized())

  request.user = user
  return next()
}

module.exports = authMiddleware
