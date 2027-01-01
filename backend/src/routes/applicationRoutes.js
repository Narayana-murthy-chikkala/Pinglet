const { Router } = require('express')
const controller = require('../controllers/applicationController')
const apiKeyRoutes = require('./apiKeyRoutes')
const authMiddleware = require('../middleware/authMiddleware')
const validateRequest = require('../middleware/validateRequest')
const validator = require('../validators/applicationValidator')

const router = Router()
const validateId = validateRequest(validator.applicationId, 'params')

router.use((request, response, next) => {
  response.set('Cache-Control', 'no-store')
  next()
}, authMiddleware)

router.post('/', validateRequest(validator.createApplication), controller.create)
router.get('/', validateRequest(validator.listApplications, 'query'), controller.list)
router.get('/:id', validateId, controller.get)
router.patch('/:id', validateId, validateRequest(validator.updateApplication), controller.update)
router.patch('/:id/status', validateId, validateRequest(validator.applicationStatus), controller.updateStatus)
router.use('/:id/api-keys', apiKeyRoutes)

module.exports = router
