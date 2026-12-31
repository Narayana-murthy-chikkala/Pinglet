const applicationService = require('../services/applicationService')

async function create(request, response) {
  const application = await applicationService.createApplication(request.user.id, request.body)
  return response.status(201).json({ application })
}

async function list(request, response) {
  const result = await applicationService.listApplications(request.user.id, response.locals.query)
  return response.json(result)
}

async function get(request, response) {
  const application = await applicationService.getApplication(request.user.id, response.locals.params.id)
  return response.json({ application })
}

async function update(request, response) {
  const application = await applicationService.updateApplication(request.user.id, response.locals.params.id, request.body)
  return response.json({ application })
}

async function updateStatus(request, response) {
  const application = await applicationService.setApplicationStatus(
    request.user.id, response.locals.params.id, request.body.isActive,
  )
  return response.json({ application })
}

module.exports = { create, list, get, update, updateStatus }
