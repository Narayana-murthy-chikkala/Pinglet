const { test } = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { createHash, randomUUID } = require('node:crypto')
const express = require('express')
const app = require('../../src/app')
const { prisma, disconnectDatabase } = require('../../src/config/database')
const apiKeyMiddleware = require('../../src/middleware/apiKeyMiddleware')
const errorHandler = require('../../src/middleware/errorHandler')

test('API key management and authentication against PostgreSQL', async (suite) => {
  const emails = Array.from({ length: 2 }, () => 'api-keys-' + randomUUID() + '@example.test')
  const password = 'Api-key-integration-test-123!'
  const testApp = express()
  testApp.get('/api/v1/key-auth-check', apiKeyMiddleware, (request, response) => {
    response.json({ application: request.application, apiKey: request.apiKey })
  })
  testApp.use(app)
  testApp.use(errorHandler)
  const server = testApp.listen(0, '127.0.0.1')

  suite.after(async () => {
    const owners = { email: { in: emails } }
    try {
      await new Promise((resolve) => server.close(resolve))
      await prisma.apiKey.deleteMany({ where: { application: { user: owners } } })
      await prisma.application.deleteMany({ where: { user: owners } })
      await prisma.user.deleteMany({ where: owners })
      assert.equal(await prisma.user.count({ where: owners }), 0)
    } finally {
      await disconnectDatabase()
    }
  })
  await once(server, 'listening')
  const baseUrl = 'http://127.0.0.1:' + server.address().port + '/api/v1'

  function request(path, { method = 'POST', token, body, key } = {}) {
    const headers = {}
    if (token) headers.Authorization = 'Bearer ' + token
    if (key) headers['X-API-Key'] = key
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    return fetch(baseUrl + path, { method, headers, body: JSON.stringify(body) })
  }

  async function createAccount(email) {
    const registration = await request('/auth/register', {
      body: { fullName: 'API Key Test User', email, password },
    })
    assert.equal(registration.status, 201)
    const login = await request('/auth/login', { body: { email, password } })
    assert.equal(login.status, 200)
    return (await login.json()).accessToken
  }

  const [ownerToken, otherToken] = await Promise.all(emails.map(createAccount))

  async function createApplication(token, name, environment) {
    const response = await request('/applications', { token, body: { name, environment } })
    assert.equal(response.status, 201)
    return (await response.json()).application
  }

  const development = await createApplication(ownerToken, 'Key Test Development', 'DEVELOPMENT')
  const production = await createApplication(ownerToken, 'Key Test Production', 'PRODUCTION')
  const inactive = await createApplication(ownerToken, 'Inactive Key Test', 'DEVELOPMENT')
  const deactivate = await request('/applications/' + inactive.id + '/status', {
    method: 'PATCH', token: ownerToken, body: { isActive: false },
  })
  assert.equal(deactivate.status, 200)

  function keyPath(id) {
    return '/applications/' + id + '/api-keys'
  }

  function createKey(id, body, token = ownerToken) {
    return request(keyPath(id), { token, body })
  }

  async function issueKey(application, name) {
    const response = await createKey(application.id, { name })
    assert.equal(response.status, 201)
    return response.json()
  }

  async function authenticate(key) {
    return request('/key-auth-check', { method: 'GET', key })
  }

  async function assertRejectedKey(response) {
    assert.equal(response.status, 401)
    assert.deepEqual(await response.json(), {
      error: { code: 'INVALID_API_KEY', message: 'A valid API key is required.' },
    })
  }

  function getKey(application, keyId, token = ownerToken) {
    return request(keyPath(application.id) + '/' + keyId, { method: 'GET', token })
  }

  function revokeKey(application, keyId, token = ownerToken) {
    return request(keyPath(application.id) + '/' + keyId + '/revoke', { method: 'PATCH', token })
  }

  async function verifyStoredKey(applicationId, body, environmentPrefix, expectedName, expectedExpiration = null) {
    const { key, apiKey } = body
    assert.deepEqual(Object.keys(body).sort(), ['apiKey', 'key'])
    assert.deepEqual(Object.keys(apiKey).sort(), [
      'applicationId', 'createdAt', 'expiresAt', 'id', 'keyPrefix', 'lastUsedAt', 'name', 'revokedAt',
    ])
    assert.ok(key.startsWith(environmentPrefix))
    assert.ok(/^[A-Za-z0-9_-]{51}$/.test(key.slice(environmentPrefix.length)))
    assert.ok(key.startsWith(apiKey.keyPrefix))
    assert.equal(apiKey.keyPrefix.length, 16)
    assert.equal(apiKey.applicationId, applicationId)
    assert.equal(apiKey.name, expectedName)
    assert.equal(apiKey.expiresAt, expectedExpiration)
    assert.equal(apiKey.lastUsedAt, null)
    assert.equal(apiKey.revokedAt, null)
    assert.ok(Number.isFinite(Date.parse(apiKey.createdAt)))

    const stored = await prisma.apiKey.findUniqueOrThrow({ where: { id: apiKey.id } })
    assert.ok(/^[a-f0-9]{64}$/.test(stored.keyHash))
    assert.ok(stored.keyHash === createHash('sha256').update(key).digest('hex'))
    assert.equal(stored.keyPrefix, apiKey.keyPrefix)
    assert.equal(JSON.stringify(stored).includes(key), false)
    return stored
  }

  await suite.test('development key is returned with safe metadata and is never persisted raw', async () => {
    const response = await createKey(development.id, { name: '  Local service  ' })
    assert.equal(response.status, 201)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const body = await response.json()
    await verifyStoredKey(development.id, body, 'nh_test_', 'Local service')

    const application = await request('/applications/' + development.id, { method: 'GET', token: ownerToken })
    assert.equal(application.status, 200)
    const details = await application.text()
    assert.equal(details.includes(body.key), false)
    assert.equal(JSON.parse(details).application.apiKeys, undefined)
    const collection = await request(keyPath(development.id), { method: 'GET', token: ownerToken })
    assert.equal(collection.status, 200)
    assert.equal((await collection.text()).includes(body.key), false)
  })

  await suite.test('production prefix and time-zone-aware expiration come from the application and request', async () => {
    const expiresAt = new Date(Date.now() + 86_400_000)
    const offsetTimestamp = new Date(expiresAt.getTime() + 330 * 60_000).toISOString().replace('Z', '+05:30')
    const response = await createKey(production.id, { name: 'Production service', expiresAt: offsetTimestamp })
    assert.equal(response.status, 201)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    await verifyStoredKey(production.id, await response.json(), 'nh_live_', 'Production service', expiresAt.toISOString())
  })

  await suite.test('multiple concurrent creations use distinct secrets and hashes for one application', async () => {
    const responses = await Promise.all([
      createKey(development.id, { name: 'Worker A' }),
      createKey(development.id, { name: 'Worker B' }),
    ])
    for (const response of responses) assert.equal(response.status, 201)
    const [first, second] = await Promise.all(responses.map((response) => response.json()))
    assert.ok(first.key !== second.key)
    const [firstRecord, secondRecord] = await Promise.all([
      verifyStoredKey(development.id, first, 'nh_test_', 'Worker A'),
      verifyStoredKey(development.id, second, 'nh_test_', 'Worker B'),
    ])
    assert.ok(firstRecord.keyHash !== secondRecord.keyHash)

    await assert.rejects(
      prisma.apiKey.create({
        data: { applicationId: development.id, name: 'Duplicate hash', keyHash: firstRecord.keyHash, keyPrefix: firstRecord.keyPrefix },
      }),
      { code: 'P2002' },
    )
  })

  await suite.test('invalid names, timestamps, fields and IDs are rejected', async () => {
    const count = await prisma.apiKey.count({ where: { applicationId: development.id } })
    for (const body of [
      {}, { name: ' ' }, { name: 'x'.repeat(121) }, { name: 'before\0after' },
      { name: 'Invalid', expiresAt: 'tomorrow' }, { name: 'Invalid', expiresAt: '2099-02-30T12:00:00Z' },
      { name: 'Invalid', expiresAt: '2099-01-01T12:00:00' }, { name: 'Invalid', expiresAt: null },
      { name: 'Invalid', environment: 'PRODUCTION' }, { name: 'Invalid', applicationId: production.id },
    ]) {
      const response = await createKey(development.id, body)
      assert.equal(response.status, 400)
      assert.equal((await response.json()).error.code, 'VALIDATION_ERROR')
    }
    const past = await createKey(development.id, {
      name: 'Expired', expiresAt: new Date(Date.now() - 60_000).toISOString(),
    })
    assert.equal(past.status, 400)
    assert.equal((await past.json()).error.code, 'API_KEY_EXPIRATION_IN_PAST')
    const invalidId = await createKey('invalid-uuid', { name: 'Invalid' })
    assert.equal(invalidId.status, 400)
    assert.equal((await invalidId.json()).error.code, 'VALIDATION_ERROR')
    assert.equal(await prisma.apiKey.count({ where: { applicationId: development.id } }), count)
  })

  await suite.test('unauthenticated callers are rejected and foreign apps look like missing apps', async () => {
    const body = { name: 'Unauthorized' }
    for (const token of [undefined, 'invalid']) {
      const response = await request(keyPath(development.id), { token, body })
      assert.equal(response.status, 401)
      assert.equal((await response.json()).error.code, 'INVALID_ACCESS_TOKEN')
    }
    for (const id of [development.id, inactive.id, randomUUID()]) {
      const response = await createKey(id, body, otherToken)
      assert.equal(response.status, 404)
      assert.deepEqual(await response.json(), {
        error: { code: 'APPLICATION_NOT_FOUND', message: 'Application not found.' },
      })
    }
    assert.equal(await prisma.apiKey.count({ where: { applicationId: development.id, name: body.name } }), 0)
  })

  await suite.test('inactive owned applications reject creation and retain no key from the request', async () => {
    const response = await createKey(inactive.id, { name: 'Inactive' })
    assert.equal(response.status, 409)
    assert.equal((await response.json()).error.code, 'APPLICATION_INACTIVE')
    assert.equal(await prisma.apiKey.count({ where: { applicationId: inactive.id } }), 0)
  })

  await suite.test('the foreign key protects application and key history', async () => {
    await assert.rejects(
      prisma.apiKey.create({
        data: {
          applicationId: randomUUID(), name: 'Orphan key', keyPrefix: 'nh_test_00000000',
          keyHash: createHash('sha256').update(randomUUID()).digest('hex'),
        },
      }),
      { code: 'P2003' },
    )
    await assert.rejects(prisma.application.delete({ where: { id: development.id } }), { code: 'P2003' })
  })

  await suite.test('valid development and production keys identify the application and update lastUsedAt', async () => {
    for (const application of [development, production]) {
      const { key, apiKey } = await issueKey(application, 'Authentication check')
      const response = await authenticate(key)
      assert.equal(response.status, 200)
      assert.deepEqual(await response.json(), {
        application: { id: application.id, userId: application.userId, environment: application.environment },
        apiKey: { id: apiKey.id },
      })
      const record = await prisma.apiKey.findUniqueOrThrow({ where: { id: apiKey.id } })
      assert.ok(record.lastUsedAt instanceof Date)
      assert.ok(record.lastUsedAt >= record.createdAt)
    }
  })

  await suite.test('missing, malformed and unrecognized keys and keys outside the header share a generic error', async () => {
    const { key } = await issueKey(development, 'Header check')
    for (const invalidKey of [undefined, 'invalid', 'nh_test_' + 'a'.repeat(51)]) {
      await assertRejectedKey(await authenticate(invalidKey))
    }
    await assertRejectedKey(await request('/key-auth-check', { method: 'GET', token: ownerToken }))
    await assertRejectedKey(await request('/key-auth-check?apiKey=' + encodeURIComponent(key), { method: 'GET' }))
  })

  await suite.test('expired keys are rejected without recording usage', async () => {
    const { key, apiKey } = await issueKey(development, 'Expired authentication')
    await prisma.apiKey.update({
      where: { id: apiKey.id }, data: { expiresAt: new Date(Date.now() - 60_000) },
    })
    await assertRejectedKey(await authenticate(key))
    const record = await prisma.apiKey.findUniqueOrThrow({ where: { id: apiKey.id } })
    assert.equal(record.lastUsedAt, null)
  })

  await suite.test('revocation immediately prevents authentication and concurrent repeated requests preserve its timestamp', async () => {
    const { key, apiKey } = await issueKey(development, 'Revoke this key')
    assert.equal((await authenticate(key)).status, 200)
    const before = await prisma.apiKey.findUniqueOrThrow({ where: { id: apiKey.id } })
    const responses = await Promise.all([
      revokeKey(development, apiKey.id), revokeKey(development, apiKey.id),
    ])
    for (const response of responses) assert.equal(response.status, 200)
    const [first, second] = await Promise.all(responses.map((response) => response.json()))
    assert.deepEqual(first, second)
    assert.equal(first.apiKey.status, 'REVOKED')
    assert.ok(Number.isFinite(Date.parse(first.apiKey.revokedAt)))
    await assertRejectedKey(await authenticate(key))
    const after = await prisma.apiKey.findUniqueOrThrow({ where: { id: apiKey.id } })
    assert.equal(after.revokedAt.toISOString(), first.apiKey.revokedAt)
    assert.equal(after.lastUsedAt.getTime(), before.lastUsedAt.getTime())
    const repeat = await revokeKey(development, apiKey.id)
    assert.equal(repeat.status, 200)
    assert.deepEqual(await repeat.json(), first)
  })

  await suite.test('deactivation suspends application keys without revoking them', async () => {
    const application = await createApplication(ownerToken, 'Suspension check', 'DEVELOPMENT')
    const { key, apiKey } = await issueKey(application, 'Suspended key')
    const statusPath = '/applications/' + application.id + '/status'
    const disable = await request(statusPath, { method: 'PATCH', token: ownerToken, body: { isActive: false } })
    assert.equal(disable.status, 200)
    await assertRejectedKey(await authenticate(key))
    const suspended = await prisma.apiKey.findUniqueOrThrow({ where: { id: apiKey.id } })
    assert.equal(suspended.revokedAt, null)
    assert.equal(suspended.lastUsedAt, null)

    const enable = await request(statusPath, { method: 'PATCH', token: ownerToken, body: { isActive: true } })
    assert.equal(enable.status, 200)
    assert.equal((await authenticate(key)).status, 200)
  })

  await suite.test('keys of an inactive owner are rejected without recording usage', async () => {
    const { key, apiKey } = await issueKey(production, 'Owner status check')
    await prisma.user.update({ where: { id: production.userId }, data: { isActive: false } })
    try {
      await assertRejectedKey(await authenticate(key))
      const record = await prisma.apiKey.findUniqueOrThrow({ where: { id: apiKey.id } })
      assert.equal(record.lastUsedAt, null)
    } finally {
      await prisma.user.update({ where: { id: production.userId }, data: { isActive: true } })
    }
  })

  await suite.test('a key fails authentication when its stored application has a different environment', async () => {
    const application = await createApplication(ownerToken, 'Mismatched key fixture', 'DEVELOPMENT')
    const { key, apiKey } = await issueKey(application, 'Mismatched key')
    // Create an inconsistent fixture directly to exercise the middleware's environment check.
    await prisma.application.update({ where: { id: application.id }, data: { environment: 'PRODUCTION' } })
    await assertRejectedKey(await authenticate(key))
    const record = await prisma.apiKey.findUniqueOrThrow({ where: { id: apiKey.id } })
    assert.equal(record.revokedAt, null)
    assert.equal(record.lastUsedAt, null)
  })

  await suite.test('environment changes revoke existing keys and switching back cannot restore them', async () => {
    const application = await createApplication(ownerToken, 'Environment lifecycle check', 'DEVELOPMENT')
    const first = await issueKey(application, 'Test environment key')
    const expired = await issueKey(application, 'Old expired key')
    await prisma.apiKey.update({
      where: { id: expired.apiKey.id }, data: { expiresAt: new Date(Date.now() - 60_000) },
    })
    const update = (environment) => request('/applications/' + application.id, {
      method: 'PATCH', token: ownerToken, body: { environment },
    })
    assert.equal((await update('DEVELOPMENT')).status, 200)
    assert.equal((await authenticate(first.key)).status, 200)
    assert.equal((await update('PRODUCTION')).status, 200)
    await assertRejectedKey(await authenticate(first.key))
    const firstRevocation = await prisma.apiKey.findUniqueOrThrow({ where: { id: first.apiKey.id } })
    assert.ok(firstRevocation.revokedAt)
    const expiredRecord = await prisma.apiKey.findUniqueOrThrow({ where: { id: expired.apiKey.id } })
    assert.equal(expiredRecord.revokedAt.getTime(), firstRevocation.revokedAt.getTime())

    const replacement = await issueKey(application, 'Production replacement')
    assert.ok(replacement.key.startsWith('nh_live_'))
    assert.equal((await authenticate(replacement.key)).status, 200)
    assert.equal((await update('DEVELOPMENT')).status, 200)
    await assertRejectedKey(await authenticate(first.key))
    await assertRejectedKey(await authenticate(replacement.key))
    const preserved = await prisma.apiKey.findUniqueOrThrow({ where: { id: first.apiKey.id } })
    assert.equal(preserved.revokedAt.getTime(), firstRevocation.revokedAt.getTime())
  })

  await suite.test('listing paginates, searches and filters safely and metadata returns only masked identifiers', async () => {
    const application = await createApplication(ownerToken, 'List key checks', 'DEVELOPMENT')
    const entries = [
      await issueKey(application, 'Batch oldest'),
      await issueKey(application, 'Batch 10%_ expired'),
      await issueKey(application, 'Batch revoked'),
      await issueKey(application, 'Latest'),
    ]
    const expiredAt = new Date(Date.now() - 60_000)
    for (const [index, entry] of entries.entries()) {
      await prisma.apiKey.update({
        where: { id: entry.apiKey.id },
        data: {
          createdAt: new Date(expiredAt.getTime() - (entries.length - index) * 1000),
          expiresAt: index === 1 || index === 2 ? expiredAt : null,
        },
      })
    }
    assert.equal((await revokeKey(application, entries[2].apiKey.id)).status, 200)

    const list = async (query) => {
      const response = await request(keyPath(application.id) + query, { method: 'GET', token: ownerToken })
      assert.equal(response.status, 200)
      assert.equal(response.headers.get('cache-control'), 'no-store')
      const text = await response.text()
      assert.equal(text.includes('keyHash'), false)
      for (const entry of entries) assert.equal(text.includes(entry.key), false)
      return JSON.parse(text)
    }
    const firstPage = await list('?limit=2')
    assert.deepEqual(firstPage.pagination, { page: 1, limit: 2, total: 4, totalPages: 2 })
    assert.deepEqual(firstPage.apiKeys.map(({ name }) => name), ['Latest', 'Batch revoked'])
    const secondPage = await list('?limit=2&page=2')
    assert.equal(secondPage.pagination.page, 2)
    assert.deepEqual(secondPage.apiKeys.map(({ name }) => name), ['Batch 10%_ expired', 'Batch oldest'])
    const search = await list('?search=bAtCh&sortOrder=asc')
    assert.deepEqual(search.apiKeys.map(({ name }) => name), ['Batch oldest', 'Batch 10%_ expired', 'Batch revoked'])
    const literal = await list('?search=' + encodeURIComponent('%_'))
    assert.equal(literal.pagination.total, 1)
    assert.equal(literal.apiKeys[0].id, entries[1].apiKey.id)
    for (const [status, expected] of [['ACTIVE', 2], ['EXPIRED', 1], ['REVOKED', 1]]) {
      const filtered = await list('?status=' + status)
      assert.equal(filtered.pagination.total, expected)
      assert.ok(filtered.apiKeys.every((apiKey) => apiKey.status === status))
    }

    const response = await getKey(application, entries[2].apiKey.id)
    assert.equal(response.status, 200)
    const { apiKey } = await response.json()
    assert.deepEqual(apiKey, firstPage.apiKeys[1])
    assert.equal(apiKey.maskedKey, entries[2].apiKey.keyPrefix + '…')
    assert.deepEqual(Object.keys(apiKey).sort(), [
      'applicationId', 'createdAt', 'expiresAt', 'id', 'lastUsedAt', 'maskedKey', 'name', 'revokedAt', 'status',
    ])
  })

  await suite.test('management rejects cross-account, wrong-application and non-JWT access and validates IDs and queries', async () => {
    const { key, apiKey } = await issueKey(development, 'Private key')
    const foreignList = await request(keyPath(development.id), { method: 'GET', token: otherToken })
    assert.equal(foreignList.status, 404)
    assert.equal((await foreignList.json()).error.code, 'APPLICATION_NOT_FOUND')
    for (const [application, token, keyId] of [
      [development, otherToken, apiKey.id],
      [production, ownerToken, apiKey.id],
      [development, ownerToken, randomUUID()],
    ]) {
      for (const response of [await getKey(application, keyId, token), await revokeKey(application, keyId, token)]) {
        assert.equal(response.status, 404)
        assert.equal((await response.json()).error.code, 'API_KEY_NOT_FOUND')
      }
    }
    const apiKeyOnly = await request(keyPath(development.id), { method: 'GET', key })
    assert.equal(apiKeyOnly.status, 401)
    assert.equal((await apiKeyOnly.json()).error.code, 'INVALID_ACCESS_TOKEN')
    for (const path of [
      keyPath('invalid'), keyPath(development.id) + '/invalid', keyPath(development.id) + '?limit=101',
      keyPath(development.id) + '?page=0', keyPath(development.id) + '?status=other',
      keyPath(development.id) + '?sortOrder=random', keyPath(development.id) + '?sortBy=name',
    ]) {
      const response = await request(path, { method: 'GET', token: ownerToken })
      assert.equal(response.status, 400)
      assert.equal((await response.json()).error.code, 'VALIDATION_ERROR')
    }
    const invalidRevoke = await revokeKey(development, 'invalid')
    assert.equal(invalidRevoke.status, 400)
    assert.equal((await authenticate(key)).status, 200)
  })
})
