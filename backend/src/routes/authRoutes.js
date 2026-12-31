const { Router } = require('express')
const authController = require('../controllers/authController')
const validateRequest = require('../middleware/validateRequest')
const { registrationSchema, loginSchema } = require('../validation/authValidation')
const { requireAuthOrigin } = require('../middleware/authOrigin')
const authMiddleware = require('../middleware/authMiddleware')

const router = Router()

router.post('/register', validateRequest(registrationSchema), authController.register)
router.post('/login', requireAuthOrigin, validateRequest(loginSchema), authController.login)
router.post('/refresh', requireAuthOrigin, authController.refresh)
router.get('/me', authMiddleware, authController.me)
router.post('/logout', requireAuthOrigin, authController.logout)

module.exports = router
