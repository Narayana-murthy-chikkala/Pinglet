function errorHandler(error, request, response, next) {
  if (response.headersSent) return next(error)

  if (error.status === 401 && ['INVALID_CREDENTIALS', 'INVALID_REFRESH_TOKEN', 'INVALID_ACCESS_TOKEN'].includes(error.code)) {
    if (error.code === 'INVALID_ACCESS_TOKEN') response.set('WWW-Authenticate', 'Bearer')
    return response.status(401).json({ error: { code: error.code, message: error.message } })
  }

  if (error.type === 'entity.parse.failed') {
    return response.status(400).json({
      error: {
        code: 'INVALID_JSON',
        message: 'Request body must contain valid JSON.',
      },
    })
  }

  if (error.type === 'entity.too.large') {
    return response.status(413).json({
      error: {
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Request body is too large.',
      },
    })
  }

  if ((error.status === 404 && ['APPLICATION_NOT_FOUND', 'API_KEY_NOT_FOUND', 'NOTIFICATION_NOT_FOUND'].includes(error.code)) ||
      (error.status === 409 && ['APPLICATION_NAME_CONFLICT', 'APPLICATION_INACTIVE', 'IDEMPOTENCY_KEY_REUSED', 'NOTIFICATION_NOT_CANCELLABLE'].includes(error.code)) ||
      (error.status === 400 && ['API_KEY_EXPIRATION_IN_PAST', 'VALIDATION_ERROR'].includes(error.code))) {
    return response.status(error.status).json({
      error: { code: error.code, message: error.message },
    })
  }

  if (['P1001', 'P1002', 'P1017', 'P2024', 'ECONNREFUSED', 'ECONNRESET'].includes(error.code)) {
    return response.status(503).json({
      error: { code: 'SERVICE_UNAVAILABLE', message: 'The database is temporarily unavailable.' },
    })
  }

  if (error.status === 409 && error.code === 'EMAIL_ALREADY_REGISTERED') {
    return response.status(409).json({
      error: {
        code: error.code,
        message: error.message,
      },
    })
  }

  console.error('Unhandled API error.')
  return response.status(500).json({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected error occurred.',
    },
  })
}

module.exports = errorHandler
