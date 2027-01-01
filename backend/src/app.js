const express = require('express')
const authRoutes = require('./routes/authRoutes')
const applicationRoutes = require('./routes/applicationRoutes')
const notificationRoutes = require('./routes/notificationRoutes')
const errorHandler = require('./middleware/errorHandler')
const cookieParser = require('cookie-parser')
const cors = require('cors')
const { allowedOrigins } = require('./middleware/authOrigin')

const app = express()

app.disable('x-powered-by')
app.use(cors({
  origin: allowedOrigins,
  credentials: true,
  methods: ['GET', 'POST', 'PATCH', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-NotifyHub-CSRF'],
}))
app.use(cookieParser())
app.use(express.json({ limit: '16kb' }))
app.use('/api/v1/auth', (request, response, next) => {
  response.set('Cache-Control', 'no-store')
  next()
}, authRoutes)
app.use('/api/v1/applications', applicationRoutes)
app.use('/api/v1/notifications', notificationRoutes)
app.use((request, response) => {
  response.status(404).json({
    error: {
      code: 'NOT_FOUND',
      message: 'The requested endpoint was not found.',
    },
  })
})
app.use(errorHandler)

module.exports = app
