const { test } = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { randomUUID } = require('node:crypto')
const app = require('../../src/app')
const { prisma, disconnectDatabase } = require('../../src/config/database')

test('application management endpoints against PostgreSQL', async (suite) => {
  const emails = Array.from({ length: 2 }, () => 'applications-' + randomUUID() + '@example.test')
  const password = 'Application-api-test-123!'
  const server = app.listen(0, '127.0.0.1')
  suite.after(async () => {
    try {
      await new Promise((resolve) => server.close(resolve))
      await prisma.application.deleteMany({ where: { user: { email: { in: emails } } } })
      await prisma.user.deleteMany({ where: { email: { in: emails } } })
    } finally {
      await disconnectDatabase()
    }
  })
  await once(server, 'listening')

  const baseUrl = 'http://127.0.0.1:' + server.address().port + '/api/v1'
  const applications = '/applications'
  const defaults = { name: 'Test Application', environment: 'DEVELOPMENT' }

  async function request(method, path, { token, body, expected = 200 } = {}) {
    const headers = {}
    if (token) headers.Authorization = 'Bearer ' + token
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const response = await fetch(baseUrl + path, { method, headers, body: JSON.stringify(body) })
    assert.equal(response.status, expected, method + ' ' + path)
    return response.json()
  }

  async function createAccount(email) {
    await request('POST', '/auth/register', {
      body: { email, password, fullName: 'Applications Test User' }, expected: 201,
    })
    const { accessToken, user } = await request('POST', '/auth/login', { body: { email, password } })
    return { token: accessToken, id: user.id }
  }

  const [owner, otherOwner] = await Promise.all(emails.map(createAccount))
  const token = owner.token

  async function create(body = defaults, account = owner) {
    const { application } = await request('POST', applications, {
      token: account.token, body, expected: 201,
    })
    return application
  }

  await suite.test('registration stores the authenticated owner and returns the new application', async () => {
    const record = await create({ ...defaults, name: '  Main Application  ' })
    assert.equal(record.name, 'Main Application')
    assert.equal(record.userId, owner.id)
    assert.equal(record.description, null)
    assert.equal(record.isActive, true)
    assert.ok(!Number.isNaN(Date.parse(record.createdAt)))
    const { application } = await request('GET', applications + '/' + record.id, { token })
    assert.deepEqual(application, record)
    assert.equal(await prisma.application.count({ where: { id: record.id, userId: owner.id } }), 1)
  })

  await suite.test('every endpoint requires authentication', async () => {
    const detail = applications + '/' + randomUUID()
    for (const [method, path, body] of [
      ['POST', applications, defaults], ['GET', applications], ['GET', detail],
      ['PATCH', detail, { name: 'Unauthorized' }], ['PATCH', detail + '/status', { isActive: false }],
    ]) {
      const { error } = await request(method, path, { body, expected: 401 })
      assert.equal(error.code, 'INVALID_ACCESS_TOKEN')
    }
  })

  await suite.test('an allowed browser origin can preflight a PATCH request', async () => {
    const origin = (process.env.CORS_ORIGINS || 'http://localhost:5173').split(',')[0].trim()
    const response = await fetch(baseUrl + applications + '/' + randomUUID(), {
      method: 'OPTIONS',
      headers: {
        Origin: origin,
        'Access-Control-Request-Method': 'PATCH',
        'Access-Control-Request-Headers': 'authorization, content-type',
      },
    })
    assert.equal(response.status, 204)
    assert.equal(response.headers.get('access-control-allow-origin'), origin)
    assert.ok(response.headers.get('access-control-allow-methods').split(',').includes('PATCH'))
  })

  await suite.test('invalid bodies, UUIDs and list query parameters return validation errors', async () => {
    for (const body of [
      {}, { ...defaults, name: '   ' }, { ...defaults, name: 'x'.repeat(121) },
      { ...defaults, environment: 'STAGING' }, { ...defaults, description: 123 },
      { ...defaults, userId: otherOwner.id }, { ...defaults, isActive: false },
      { ...defaults, name: 'before\0after' },
    ]) {
      const { error } = await request('POST', applications, { token, body, expected: 400 })
      assert.equal(error.code, 'VALIDATION_ERROR')
    }

    for (const query of [
      'page=0', 'page=1.5', 'page=1000001', 'limit=101', 'limit=1&limit=2',
      'isActive=0', 'environment=STAGING', 'sortBy=userId', 'sortOrder=random', 'userId=' + otherOwner.id,
    ]) {
      const { error } = await request('GET', applications + '?' + query, { token, expected: 400 })
      assert.equal(error.code, 'VALIDATION_ERROR')
    }

    const detail = await create({ ...defaults, name: 'Validation Example' })
    const owned = applications + '/' + detail.id
    for (const body of [{}, { name: '' }, { description: false }, { userId: otherOwner.id }, { isActive: false }]) {
      await request('PATCH', owned, { token, body, expected: 400 })
    }
    await request('PATCH', owned + '/status', { token, body: { isActive: 'false' }, expected: 400 })
    await request('PATCH', owned + '/status', { token, body: { isActive: false, name: 'Invalid' }, expected: 400 })
    await request('GET', applications + '/not-a-uuid', { token, expected: 400 })
    await request('PATCH', applications + '/not-a-uuid', { token, body: { name: 'Invalid' }, expected: 400 })
    await request('PATCH', applications + '/not-a-uuid/status', { token, body: { isActive: false }, expected: 400 })
  })

  await suite.test('duplicate names conflict only for the same owner and environment', async () => {
    const first = await create(defaults)
    const duplicate = await request('POST', applications, { token, body: defaults, expected: 409 })
    assert.equal(duplicate.error.code, 'APPLICATION_NAME_CONFLICT')
    const production = await create({ ...defaults, environment: 'PRODUCTION' })
    const other = await create(defaults, otherOwner)
    assert.equal(production.name, first.name)
    assert.equal(other.userId, otherOwner.id)

    const environmentConflict = await request('PATCH', applications + '/' + production.id, {
      token, body: { environment: 'DEVELOPMENT' }, expected: 409,
    })
    assert.equal(environmentConflict.error.code, 'APPLICATION_NAME_CONFLICT')
    const different = await create({ ...defaults, name: 'Different Name' })
    const { error } = await request('PATCH', applications + '/' + different.id, {
      token, body: { name: first.name }, expected: 409,
    })
    assert.equal(error.code, 'APPLICATION_NAME_CONFLICT')
  })

  await suite.test('concurrent duplicate registrations create exactly one row', async () => {
    const body = { ...defaults, name: 'Concurrent Registration' }
    const responses = await Promise.all(Array.from({ length: 3 }, () =>
      fetch(baseUrl + applications, {
        method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
    ))
    assert.deepEqual(responses.map((response) => response.status).sort(), [201, 409, 409])
    for (const response of responses) {
      const data = await response.json()
      if (response.status === 409) assert.equal(data.error.code, 'APPLICATION_NAME_CONFLICT')
    }
    assert.equal(await prisma.application.count({ where: { ...body, userId: owner.id } }), 1)
  })

  await suite.test('list supports scoped counts, pagination, search, filters and both sort fields', async () => {
    const alphabetical = ['List Alpha', 'List Beta', 'List Gamma']
    for (const [index, name] of alphabetical.entries()) {
      const record = await create({ name, environment: 'PRODUCTION' })
      await prisma.application.update({
        where: { id: record.id },
        data: { createdAt: new Date(Date.UTC(2026, 0, alphabetical.length - index)), isActive: index !== 1 },
      })
    }
    await create({ name: 'List Other User', environment: 'PRODUCTION' }, otherOwner)

    const all = await request('GET', applications, { token })
    assert.ok(all.applications.every(({ userId }) => userId === owner.id))
    assert.deepEqual(all.pagination, { page: 1, limit: 20, total: all.applications.length, totalPages: 1 })
    const filter = applications + '?search=lIsT&environment=PRODUCTION'
    const first = await request('GET', filter + '&limit=2&sortBy=name&sortOrder=asc', { token })
    assert.deepEqual(first.applications.map(({ name }) => name), alphabetical.slice(0, 2))
    assert.deepEqual(first.pagination, { page: 1, limit: 2, total: 3, totalPages: 2 })
    const second = await request('GET', filter + '&page=2&limit=2&sortBy=name&sortOrder=asc', { token })
    assert.deepEqual(second.applications.map(({ name }) => name), alphabetical.slice(2))
    const dateOrder = await request('GET', filter + '&sortBy=createdAt&sortOrder=asc', { token })
    assert.deepEqual(dateOrder.applications.map(({ name }) => name), [...alphabetical].reverse())
    const inactive = await request('GET', filter + '&isActive=false', { token })
    assert.deepEqual(inactive.applications.map(({ name }) => name), ['List Beta'])
    assert.equal(inactive.pagination.total, 1)
    const active = await request('GET', filter + '&isActive=true', { token })
    assert.equal(active.pagination.total, 2)
    const beyondLast = await request('GET', filter + '&page=3&limit=2', { token })
    assert.deepEqual(beyondLast, { applications: [], pagination: { page: 3, limit: 2, total: 3, totalPages: 2 } })

    await create({ ...defaults, name: 'Literal 10%_ Done' })
    const literal = await request('GET', applications + '?search=' + encodeURIComponent('%_'), { token })
    assert.deepEqual(literal.applications.map(({ name }) => name), ['Literal 10%_ Done'])
  })

  await suite.test('detail updates change only allowed fields and can clear the description', async () => {
    const record = await create({ ...defaults, name: 'Update Example', description: 'Original' })
    const path = applications + '/' + record.id
    const { application } = await request('PATCH', path, {
      token, body: { name: '  Renamed  ', description: 'Updated', environment: 'PRODUCTION' },
    })
    assert.equal(application.name, 'Renamed')
    assert.equal(application.description, 'Updated')
    assert.equal(application.environment, 'PRODUCTION')
    for (const key of ['id', 'userId', 'isActive', 'createdAt']) assert.equal(application[key], record[key])
    const cleared = await request('PATCH', path, { token, body: { description: null } })
    assert.equal(cleared.application.description, null)
    assert.deepEqual(await request('GET', path, { token }), cleared)
  })

  await suite.test('setting status is idempotent and preserves the application', async () => {
    const record = await create({ ...defaults, name: 'Status Example' })
    const path = applications + '/' + record.id
    const changeStatus = (isActive) => request('PATCH', path + '/status', { token, body: { isActive } })
    const same = await changeStatus(true)
    assert.deepEqual(same.application, record)
    const [deactivated, repeated] = await Promise.all([changeStatus(false), changeStatus(false)])
    assert.equal(deactivated.application.isActive, false)
    assert.deepEqual(repeated, deactivated)
    assert.deepEqual(await request('GET', path, { token }), deactivated)
    const activated = await changeStatus(true)
    assert.equal(activated.application.isActive, true)
    assert.deepEqual(await changeStatus(true), activated)
  })

  await suite.test('foreign and missing applications return the same 404 and cannot be updated', async () => {
    const record = await create({ ...defaults, name: 'Private Application' }, otherOwner)
    const notFound = { error: { code: 'APPLICATION_NOT_FOUND', message: 'Application not found.' } }
    for (const id of [record.id, randomUUID()]) {
      const path = applications + '/' + id
      for (const [method, suffix, body] of [
        ['GET', '', undefined],
        ['PATCH', '', { name: 'Cross Account' }],
        ['PATCH', '/status', { isActive: false }],
      ]) {
        const result = await request(method, path + suffix, { token, body, expected: 404 })
        assert.deepEqual(result, notFound)
      }
    }
    assert.deepEqual(await request('GET', applications + '/' + record.id, { token: otherOwner.token }), { application: record })
  })
})
