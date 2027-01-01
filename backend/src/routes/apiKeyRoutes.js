const { Router } = require('express')
const controller = require('../controllers/apiKeyController')
const validateRequest = require('../middleware/validateRequest')
const { applicationId } = require('../validators/applicationValidator')
const { apiKeyId, createApiKey, listApiKeys } = require('../validators/apiKeyValidator')

const router = Router({ mergeParams: true })
const validateApplicationId = validateRequest(applicationId, 'params')
const validateApiKeyId = validateRequest(apiKeyId, 'params')

router.post('/', validateApplicationId, validateRequest(createApiKey), controller.create)
router.get('/', validateApplicationId, validateRequest(listApiKeys, 'query'), controller.list)
router.get('/:keyId', validateApiKeyId, controller.get)
router.patch('/:keyId/revoke', validateApiKeyId, controller.revoke)

module.exports = router
