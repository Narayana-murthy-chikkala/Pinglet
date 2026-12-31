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

  if ((error.status === 404 && error.code === 'APPLICATION_NOT_FOUND') ||
      (error.status === 409 && error.code === 'APPLICATION_NAME_CONFLICT')) {
    return response.status(error.status).json({
      error: { code: error.code, message: error.message },
    })
  }

  if (error.code === 'P2002') {
    return response.status(409).json({
      error: {
        code: 'EMAIL_ALREADY_REGISTERED',
        message: 'An account with this email address already exists.',
      },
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
