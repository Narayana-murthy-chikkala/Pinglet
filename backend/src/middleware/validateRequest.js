function validateRequest(schema) {
  return (request, response, next) => {
    const result = schema.safeParse(request.body)

    if (!result.success) {
      return response.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Request validation failed.',
          details: result.error.issues.map(({ path, message }) => ({
            field: path.join('.'),
            message,
          })),
        },
      })
    }

    request.body = result.data
    return next()
  }
}

module.exports = validateRequest
