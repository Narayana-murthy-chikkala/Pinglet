function validateRequest(schema, source = 'body') {
  return (request, response, next) => {
    const result = schema.safeParse(request[source])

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

    if (source === 'body') request.body = result.data
    else response.locals[source] = result.data

    return next()
  }
}

module.exports = validateRequest
