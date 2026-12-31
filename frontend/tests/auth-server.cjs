process.env.ACCESS_TOKEN_TTL_SECONDS = '3'
process.env.CORS_ORIGINS = 'http://localhost:5174'
process.env.PORT = '3001'
process.env.NODE_ENV = 'development'
require('../../backend/src/server.js')
