const { Router } = require('express')
const apiKeyMiddleware = require('../middleware/apiKeyMiddleware')
const validate = require('../middleware/validateRequest')
const schema = require('../validators/notificationValidator')
const controller = require('../controllers/notificationController')

const router = Router()
router.use((request, response, next) => {
  response.set('Cache-Control', 'no-store')
  next()
}, apiKeyMiddleware)
router.post('/', validate(schema.headers, 'headers'), validate(schema.submit), controller.submit)
router.get('/', validate(schema.history, 'query'), controller.list)
router.get('/:id', validate(schema.params, 'params'), controller.get)
router.post('/:id/cancel', validate(schema.params, 'params'), validate(schema.emptyBody), controller.cancel)

module.exports = router
