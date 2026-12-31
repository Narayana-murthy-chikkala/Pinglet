const allowedOrigins = (process.env.CORS_ORIGINS || 'http://localhost:5173,http://127.0.0.1:5173')
  .split(',').map((origin) => origin.trim()).filter(Boolean)

function requireAuthOrigin(request, response, next) {
  const origin = request.get('Origin')
  const path = request.path.toLowerCase().replace(/\/+$/, '')
  if ((origin && !allowedOrigins.includes(origin)) ||
      (['/refresh', '/logout'].includes(path) && (!origin || request.get('X-NotifyHub-CSRF') !== '1'))) {
    return response.status(403).json({
      error: { code: 'FORBIDDEN_ORIGIN', message: 'Request origin or CSRF header is invalid.' },
    })
  }
  return next()
}

module.exports = { allowedOrigins, requireAuthOrigin }
