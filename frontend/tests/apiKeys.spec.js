import { test, expect } from '@playwright/test'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'

const require = createRequire(import.meta.url)
const { prisma, disconnectDatabase } = require('../../backend/src/config/database.js')
const { generateApiKey } = require('../../backend/src/utils/apiKey.js')
const api = 'http://localhost:3001/api/v1'
const keyPage = '/dashboard/api-keys'
const emails = []
const browserErrors = new WeakMap()

test.beforeEach(async ({ page }) => {
  const errors = []
  browserErrors.set(page, errors)
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error' && !/Failed to load resource:.*(401|409|503)/.test(message.text())) {
      errors.push(message.text())
    }
  })
})

test.afterEach(async ({ page }) => {
  expect(browserErrors.get(page)).toEqual([])
})

test.afterAll(async () => {
  try {
    const user = { email: { in: emails } }
    await prisma.apiKey.deleteMany({ where: { application: { user } } })
    await prisma.application.deleteMany({ where: { user } })
    await prisma.user.deleteMany({ where: user })
    expect(await prisma.user.count({ where: user })).toBe(0)
  } finally {
    await disconnectDatabase()
  }
})

async function createSession(page) {
  const email = 'key-browser-' + randomUUID() + '@example.test'
  const password = 'Browser-key-test-123!'
  emails.push(email)
  const registration = await page.request.post(api + '/auth/register', {
    data: { fullName: 'API Keys Browser Test', email, password },
  })
  expect(registration.status()).toBe(201)
  const { user } = await registration.json()
  const login = await page.request.post(api + '/auth/login', {
    headers: { Origin: 'http://localhost:5174' }, data: { email, password },
  })
  expect(login.status()).toBe(200)
  return user.id
}

function createApplication(userId, name = 'Billing', environment = 'DEVELOPMENT', isActive = true) {
  return prisma.application.create({ data: { userId, name, environment, isActive } })
}

function fixtureKey(application, data) {
  const { keyPrefix, keyHash } = generateApiKey(application.environment)
  return { applicationId: application.id, keyPrefix, keyHash, ...data }
}

function isList(url, applicationId) {
  return url.pathname === '/api/v1/applications/' + applicationId + '/api-keys'
}

function openGenerate(page) {
  return page.getByRole('button', { name: 'Generate API key', exact: true }).first().click()
}

test('application selection, guarded generation, one-time reveal, copy, masked details and revocation', async ({ page, context }) => {
  const messages = []
  page.on('console', (message) => messages.push(message.text()))
  const userId = await createSession(page)
  await createApplication(userId, 'Alpha')
  const billing = await createApplication(userId, 'Billing', 'PRODUCTION')
  const dormant = await createApplication(userId, 'Dormant', 'DEVELOPMENT', false)
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/dashboard')
  await expect(page.getByRole('heading', { name: 'Welcome, API Keys Browser Test' })).toBeVisible()
  await page.evaluate(async () => {
    const { store } = await import('/src/redux/store.js')
    const dispatch = store.dispatch
    window.keyTestActions = []
    store.dispatch = (action) => {
      if (typeof action !== 'function') window.keyTestActions.push(JSON.stringify(action))
      return dispatch(action)
    }
  })
  await page.getByRole('navigation', { name: 'Dashboard navigation' }).getByRole('link', { name: 'API Keys' }).click()
  await expect(page.getByRole('heading', { name: 'No API keys yet' })).toBeVisible()
  const selector = page.getByLabel('Application', { exact: true })
  await selector.selectOption(dormant.id)
  await expect(page.getByText('Activate this application before generating new keys.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Generate API key', exact: true })).toBeDisabled()
  await selector.selectOption({ label: 'Alpha · Development' })
  await openGenerate(page)
  const form = page.getByRole('dialog', { name: 'Generate API key' })
  const generate = form.getByRole('button', { name: 'Generate API key' })
  await expect(form.locator('option[value="' + dormant.id + '"]')).toBeDisabled()
  await generate.click()
  await expect(form.getByRole('alert')).toContainText('Enter a key name')
  await form.getByLabel('API key name').fill('Invoice worker')
  await form.getByLabel('Expiration date and time').fill('2020-01-01T12:00')
  await generate.click()
  await expect(form.getByRole('alert')).toContainText('in the future')
  await form.getByLabel('Application', { exact: true }).selectOption(billing.id)
  await form.getByLabel('Expiration date and time').fill('2099-01-01T12:00')

  const target = (url) => isList(url, billing.id)
  let release
  const gate = new Promise((resolve) => { release = resolve })
  let posts = 0
  const holdCreation = async (route) => {
    if (route.request().method() === 'POST') {
      posts += 1
      await gate
    }
    await route.continue()
  }
  await page.route(target, holdCreation)
  try {
    await generate.click()
    await expect(form.getByRole('button', { name: 'Generating…' })).toBeDisabled()
    await expect(form.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    await page.keyboard.press('Escape')
    await expect(form).toBeVisible()
    await expect.poll(() => posts).toBe(1)
  } finally {
    release()
  }

  const reveal = page.getByRole('dialog', { name: 'Save your API key' })
  await expect(reveal).toContainText('will not be displayed again')
  await expect(reveal).toContainText('Billing · Production')
  await expect(reveal.locator('time')).toHaveCount(1)
  const secret = await reveal.getByLabel('Complete API key').inputValue()
  expect(/^nh_live_[A-Za-z0-9_-]{51}$/.test(secret)).toBe(true)
  await reveal.getByRole('button', { name: 'Copy', exact: true }).click()
  await expect(reveal.getByRole('status')).toHaveText('API key copied.')
  expect(await page.evaluate(async (key) => {
    const copiesMatch = (await navigator.clipboard.readText()) === key
    await navigator.clipboard.writeText('')
    return copiesMatch
  }, secret)).toBe(true)

  async function checkClientState() {
    expect(await page.evaluate(async (key) => {
      const { store } = await import('/src/redux/store.js')
      const state = JSON.stringify(store.getState())
      const actions = JSON.stringify(window.keyTestActions)
      const storage = JSON.stringify([localStorage, sessionStorage])
      return actions.includes('apiKeys/apiKeyOperationStarted') &&
        ![state, actions, storage].some((value) => value.includes(key))
    }, secret)).toBe(true)
    expect(messages.some((message) => message.includes(secret))).toBe(false)
  }

  await checkClientState()
  await reveal.getByRole('button', { name: 'Done' }).click()
  await expect(reveal).toHaveCount(0)
  await expect(page.getByLabel('Complete API key')).toHaveCount(0)
  await expect(selector).toHaveValue(billing.id)
  const row = page.getByRole('row').filter({ hasText: 'Invoice worker' })
  await expect(row).toContainText(secret.slice(0, 16) + '…')
  await expect(row.getByText('Active', { exact: true })).toBeVisible()
  await checkClientState()

  const record = await prisma.apiKey.findFirstOrThrow({ where: { applicationId: billing.id, name: 'Invoice worker' } })
  const fetched = page.waitForResponse((response) => response.url().endsWith('/api-keys/' + record.id) && response.ok())
  await row.getByRole('button', { name: 'View Invoice worker' }).click()
  await fetched
  const details = page.getByRole('dialog', { name: 'API key details' })
  await expect(details).toContainText('Billing · Production')
  await expect(details.locator('time')).toHaveCount(2)
  await expect(details.getByText('Never', { exact: true })).toBeVisible()
  await expect(details.getByLabel('Complete API key')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(details).toBeHidden()

  await row.getByRole('button', { name: 'Revoke Invoice worker' }).click()
  const revoke = page.getByRole('dialog', { name: 'Revoke API key' })
  await expect(revoke).toContainText('Revocation is permanent')
  await revoke.getByRole('button', { name: 'Cancel' }).click()
  await expect(row.getByText('Active', { exact: true })).toBeVisible()
  await row.getByRole('button', { name: 'Revoke Invoice worker' }).click()
  const failRevoke = (route) => route.fulfill({ status: 503, json: { error: { message: 'Unavailable' } } })
  await page.route('**/api-keys/*/revoke', failRevoke)
  await revoke.getByRole('button', { name: 'Revoke API key', exact: true }).click()
  await expect(revoke.getByRole('alert')).toContainText('could not be completed')
  await page.unroute('**/api-keys/*/revoke', failRevoke)
  await revoke.getByRole('button', { name: 'Revoke API key', exact: true }).click()
  await expect(page.getByText('API key revoked.')).toBeVisible()
  await expect(row.getByText('Revoked', { exact: true })).toBeVisible()
  await expect(row.getByRole('button', { name: 'Revoke Invoice worker' })).toBeDisabled()
  await row.getByRole('button', { name: 'View Invoice worker' }).click()
  await expect(details.locator('time')).toHaveCount(3)
  await checkClientState()
})

test('key search, status filters, sorting, pagination and superseded search requests', async ({ page }) => {
  const userId = await createSession(page)
  const alpha = await createApplication(userId, 'Alpha')
  const beta = await createApplication(userId, 'Beta')
  const now = Date.now()
  await prisma.apiKey.createMany({
    data: Array.from({ length: 24 }, (_, index) => fixtureKey(alpha, {
      name: 'Worker ' + String(index).padStart(2, '0'),
      createdAt: new Date(now - (24 - index) * 120_000),
      expiresAt: index === 0 || index === 1 ? new Date(now - 60_000) : null,
      revokedAt: index === 1 ? new Date(now - 30_000) : null,
    })).concat(fixtureKey(beta, { name: 'Beta worker' })),
  })
  await page.goto(keyPage)
  await expect(page.getByText('Showing 1–20 of 24 API keys')).toBeVisible()
  const rows = page.getByRole('table', { name: 'API keys' }).locator('tbody tr')
  await expect(rows).toHaveCount(20)
  await expect(rows.first()).toContainText('Worker 23')
  await page.getByRole('button', { name: 'Next' }).click()
  await expect(page.getByText('Page 2 of 2')).toBeVisible()
  await expect(rows).toHaveCount(4)
  await page.getByLabel('Sort by').selectOption('asc')
  await expect(page.getByText('Page 1 of 2')).toBeVisible()
  await expect(rows.first()).toContainText('Worker 00')
  await page.getByLabel('Status', { exact: true }).selectOption('EXPIRED')
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('Worker 00')
  await expect(rows.first()).toContainText('Expired')
  await page.getByLabel('Status', { exact: true }).selectOption('REVOKED')
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('Worker 01')
  await expect(rows.first()).toContainText('Revoked')
  await page.getByLabel('Application', { exact: true }).selectOption(beta.id)
  await expect(page.getByRole('heading', { name: 'No matching API keys' })).toBeVisible()
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await expect(rows.first()).toContainText('Beta worker')
  await page.getByLabel('Application', { exact: true }).selectOption(alpha.id)
  await expect(rows).toHaveCount(20)

  const search = page.getByRole('searchbox', { name: 'Search' })
  const searches = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (isList(url, alpha.id) && url.searchParams.get('search')) searches.push(url.searchParams.get('search'))
  })
  await search.pressSequentially('worker 0', { delay: 20 })
  await expect(rows).toHaveCount(10)
  expect(searches.length > 0 && searches.every((value) => value === 'worker 0')).toBe(true)

  const oldSearch = (url) => isList(url, alpha.id) && url.searchParams.get('search') === 'Worker 00'
  let release
  let finish
  const gate = new Promise((resolve) => { release = resolve })
  const finished = new Promise((resolve) => { finish = resolve })
  await page.route(oldSearch, async (route) => {
    try {
      const response = await route.fetch()
      await gate
      await route.fulfill({ response })
    } catch {
      // A superseded request may already have been aborted.
    } finally {
      finish()
    }
  })
  try {
    const started = page.waitForRequest((request) => oldSearch(new URL(request.url())))
    await search.fill('Worker 00')
    await started
    await search.fill('Worker 23')
    await expect(rows).toHaveCount(1)
    await expect(rows.first()).toContainText('Worker 23')
  } finally {
    release()
  }
  await finished
  await expect(rows.first()).toContainText('Worker 23')
  await expect(page.getByText('Page 1 of 1')).toBeVisible()
})

test('loading, retry, responsive layout, and inactive application rejection during generation', async ({ page }, testInfo) => {
  const userId = await createSession(page)
  const application = await createApplication(userId, 'Mobile billing and invoice processing')
  await prisma.apiKey.create({
    data: fixtureKey(application, { name: 'VeryLongWorkerName'.repeat(5), lastUsedAt: new Date() }),
  })
  const target = (url) => isList(url, application.id)
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const rejectList = async (route) => {
    await gate
    await route.fulfill({ status: 503, json: { error: { message: 'Unavailable' } } })
  }
  await page.route(target, rejectList)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(keyPage)
  try {
    await expect(page.getByText('Loading API keys…')).toBeVisible()
  } finally {
    release()
  }
  await expect(page.getByRole('heading', { name: 'Could not load API keys' })).toBeVisible()
  await expect(page.getByRole('alert')).toBeVisible()
  await page.unroute(target, rejectList)
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByRole('table', { name: 'API keys' })).toBeVisible()

  for (const width of [320, 390, 768, 1280, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await expect(page.getByRole('button', { name: /^View VeryLongWorkerName/ })).toBeVisible()
    if (width === 390 || width === 1440) {
      await page.screenshot({ path: testInfo.outputPath('api-keys-' + width + '.png') })
    }
    await openGenerate(page)
    const dialog = page.getByRole('dialog', { name: 'Generate API key' })
    await expect(dialog.getByRole('button', { name: 'Generate API key' })).toBeVisible()
    const bounds = await dialog.boundingBox()
    expect(bounds.x).toBeGreaterThanOrEqual(0)
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width)
    await dialog.getByRole('button', { name: 'Cancel' }).click()
  }

  await openGenerate(page)
  const generate = page.getByRole('dialog', { name: 'Generate API key' })
  await prisma.application.update({ where: { id: application.id }, data: { isActive: false } })
  await generate.getByLabel('API key name').fill('Do not issue')
  await generate.getByRole('button', { name: 'Generate API key' }).click()
  await expect(generate.getByRole('alert')).toContainText('Activate the application')
  await expect(page.getByRole('dialog', { name: 'Save your API key' })).toHaveCount(0)
  expect(await prisma.apiKey.count({ where: { applicationId: application.id } })).toBe(1)
})

test('protected routes, JWT expiry recovery and Redux cleanup on logout', async ({ page }) => {
  await page.goto(keyPage)
  await expect(page).toHaveURL('/login')
  const userId = await createSession(page)
  const application = await createApplication(userId)
  await prisma.apiKey.create({ data: fixtureKey(application, { name: 'Session check' }) })
  await page.goto(keyPage)
  await expect(page.getByRole('button', { name: 'View Session check' })).toBeVisible()

  const expiresAt = await page.evaluate(async () => {
    const { store } = await import('/src/redux/store.js')
    return JSON.parse(atob(store.getState().auth.accessToken.split('.')[1])).exp
  })
  await expect.poll(() => page.evaluate(() => Date.now() / 1000)).toBeGreaterThan(expiresAt + 0.2)
  const expired = page.waitForResponse((response) => isList(new URL(response.url()), application.id) && response.status() === 401)
  const refreshed = page.waitForResponse((response) => response.url().endsWith('/auth/refresh') && response.ok())
  const retried = page.waitForResponse((response) => isList(new URL(response.url()), application.id) && response.ok())
  await page.getByLabel('Sort by').selectOption('asc')
  await Promise.all([expired, refreshed, retried])
  await expect(page.getByRole('button', { name: 'View Session check' })).toBeVisible()

  await page.getByRole('button', { name: 'Profile menu for API Keys Browser Test' }).click()
  await page.getByRole('button', { name: 'Log out', exact: true }).click()
  await expect(page).toHaveURL('/login')
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeEnabled()
  expect(await page.evaluate(async () => {
    const { store } = await import('/src/redux/store.js')
    const { records, pagination, query, status, operation } = store.getState().apiKeys
    return records.length === 0 && pagination === null && query === null && status === 'idle' && operation.status === 'idle'
  })).toBe(true)
})
