import { test, expect } from '@playwright/test'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'

const require = createRequire(import.meta.url)
const { prisma, disconnectDatabase } = require('../../backend/src/config/database.js')
const applicationPage = '/dashboard/applications'
const api = 'http://localhost:3001/api/v1'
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
    await prisma.application.deleteMany({ where: { user: { email: { in: emails } } } })
    await prisma.user.deleteMany({ where: { email: { in: emails } } })
  } finally {
    await disconnectDatabase()
  }
})

async function createSession(page) {
  const email = 'applications-browser-' + randomUUID() + '@example.test'
  const password = 'Browser-applications-test-123!'
  emails.push(email)
  const registration = await page.request.post(api + '/auth/register', {
    data: { fullName: 'Applications Browser Test', email, password },
  })
  expect(registration.status()).toBe(201)
  const { user } = await registration.json()
  const login = await page.request.post(api + '/auth/login', {
    headers: { Origin: 'http://localhost:5174' },
    data: { email, password },
  })
  expect(login.status()).toBe(200)
  return user.id
}

function openCreate(page) {
  return page.getByRole('button', { name: 'Create application', exact: true }).first().click()
}

function isApplicationList(url) {
  return url.pathname === '/api/v1/applications'
}

async function waitForExpiry(page) {
  const expiresAt = await page.evaluate(async () => {
    const { store } = await import('/src/redux/store.js')
    return JSON.parse(atob(store.getState().auth.accessToken.split('.')[1])).exp
  })
  await expect.poll(() => page.evaluate(() => Date.now() / 1000)).toBeGreaterThan(expiresAt + 0.2)
}

test('create, view and copy details, edit, and confirm status changes', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const userId = await createSession(page)
  await page.goto(applicationPage)
  await expect(page.getByRole('heading', { name: 'No applications yet' })).toBeVisible()

  await openCreate(page)
  const form = page.getByRole('dialog', { name: 'Create application' })
  await form.getByRole('button', { name: 'Create application' }).click()
  await expect(form.getByRole('alert')).toContainText('Enter a name')
  await form.getByLabel('Application name').fill('Billing')
  await form.getByLabel('Description').fill('Invoices and receipts')
  await form.getByLabel('Environment').selectOption('PRODUCTION')
  await form.getByRole('button', { name: 'Create application' }).click()
  await expect(form).toBeHidden()
  await expect(page.getByRole('status').filter({ hasText: 'Application created.' })).toBeVisible()

  await openCreate(page)
  await form.getByLabel('Application name').fill('Billing')
  await form.getByLabel('Environment').selectOption('PRODUCTION')
  await form.getByRole('button', { name: 'Create application' }).click()
  await expect(form.getByRole('alert')).toContainText('already exists in this environment')
  await expect(form.getByRole('button', { name: 'Create application' })).toBeEnabled()
  await form.getByRole('button', { name: 'Cancel' }).click()

  const record = await prisma.application.findFirstOrThrow({ where: { userId, name: 'Billing' } })
  const detailResponse = page.waitForResponse((response) =>
    response.url().endsWith('/applications/' + record.id) && response.status() === 200,
  )
  await page.getByRole('button', { name: 'View Billing', exact: true }).click()
  await detailResponse
  const details = page.getByRole('dialog', { name: 'Application details' })
  for (const value of [record.id, 'Billing', 'Invoices and receipts', 'Production', 'Active', 'Created', 'Last modified']) {
    await expect(details.getByText(value, { exact: true })).toBeVisible()
  }
  await expect(details.locator('time')).toHaveCount(2)
  await details.getByRole('button', { name: 'Copy application ID' }).click()
  await expect(details.getByRole('status')).toHaveText('Application ID copied.')
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(record.id)
  await page.keyboard.press('Escape')
  await expect(details).toBeHidden()

  await page.getByRole('button', { name: 'Edit Billing', exact: true }).click()
  const edit = page.getByRole('dialog', { name: 'Edit application' })
  await expect(edit.getByLabel('Application name')).toHaveValue('Billing')
  await expect(edit.getByLabel('Description')).toHaveValue('Invoices and receipts')
  await expect(edit.getByLabel('Environment')).toHaveValue('PRODUCTION')
  await edit.getByLabel('Application name').fill('Billing Web')
  await edit.getByLabel('Description').clear()
  await edit.getByLabel('Environment').selectOption('DEVELOPMENT')
  await edit.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByRole('button', { name: 'View Billing Web', exact: true })).toBeVisible()
  await expect(page.getByText('Application updated.')).toBeVisible()

  await page.getByRole('button', { name: 'Deactivate Billing Web', exact: true }).click()
  const deactivate = page.getByRole('dialog', { name: 'Deactivate application' })
  await expect(deactivate).toContainText('preserves the application record')
  await deactivate.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('row').filter({ hasText: 'Billing Web' }).getByText('Active', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Deactivate Billing Web', exact: true }).click()
  const rejectStatus = (route) => route.fulfill({
    status: 503, contentType: 'application/json', json: { error: { message: 'Status update is temporarily unavailable.' } },
  })
  await page.route('**/applications/*/status', rejectStatus)
  await deactivate.getByRole('button', { name: 'Deactivate', exact: true }).click()
  await expect(deactivate.getByRole('alert')).toContainText('Status update is temporarily unavailable.')
  await page.unroute('**/applications/*/status', rejectStatus)
  await deactivate.getByRole('button', { name: 'Deactivate', exact: true }).click()
  await expect(page.getByText('Application deactivated.')).toBeVisible()
  await expect(page.getByRole('row').filter({ hasText: 'Billing Web' }).getByText('Inactive', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Activate Billing Web', exact: true }).click()
  await page.getByRole('dialog', { name: 'Activate application' }).getByRole('button', { name: 'Activate', exact: true }).click()
  await expect(page.getByText('Application activated.')).toBeVisible()
  const updated = await prisma.application.findUniqueOrThrow({ where: { id: record.id } })
  expect(updated).toMatchObject({ name: 'Billing Web', description: null, environment: 'DEVELOPMENT', isActive: true })
})

test('server pagination, sorting, filters, debounce and a superseded search', async ({ page }) => {
  const userId = await createSession(page)
  await prisma.application.createMany({
    data: Array.from({ length: 24 }, (_, index) => ({
      userId,
      name: 'Project ' + String(index).padStart(2, '0'),
      environment: index < 20 ? 'DEVELOPMENT' : 'PRODUCTION',
      isActive: index % 2 === 0,
      createdAt: new Date(Date.UTC(2026, 0, index + 1)),
    })),
  })
  await page.goto(applicationPage)
  await expect(page.getByText('Showing 1–20 of 24 applications')).toBeVisible()
  const rows = page.getByRole('table', { name: 'Applications' }).locator('tbody tr')
  await expect(rows).toHaveCount(20)
  await expect(rows.first()).toContainText('Project 23')
  await page.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(page.getByText('Page 2 of 2')).toBeVisible()
  await expect(rows).toHaveCount(4)
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeDisabled()
  await page.getByLabel('Sort by').selectOption('name:asc')
  await expect(page.getByText('Page 1 of 2')).toBeVisible()
  await expect(rows.first()).toContainText('Project 00')
  await page.getByLabel('Sort by').selectOption('createdAt:asc')
  await expect(rows.first()).toContainText('Project 00')
  await page.getByLabel('Environment', { exact: true }).selectOption('PRODUCTION')
  await page.getByLabel('Status', { exact: true }).selectOption('false')
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText('Project 21')
  await page.getByRole('searchbox', { name: 'Search' }).fill('no matches')
  await expect(page.getByRole('heading', { name: 'No matching applications' })).toBeVisible()
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await expect(rows).toHaveCount(20)

  const searches = []
  const search = page.getByRole('searchbox', { name: 'Search' })
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (request.method() === 'GET' && isApplicationList(url) && url.searchParams.has('search')) {
      searches.push(url.searchParams.get('search'))
    }
  })
  await search.pressSequentially('project 0', { delay: 20 })
  await expect(rows).toHaveCount(10)
  expect(searches.every((term) => term === 'project 0')).toBe(true)
  expect(searches.length).toBeGreaterThan(0)

  const oldSearch = (url) => isApplicationList(url) && url.searchParams.get('search') === 'Project 01'
  let releaseOld
  const waitForRelease = new Promise((resolve) => { releaseOld = resolve })
  let finishOld
  const oldFinished = new Promise((resolve) => { finishOld = resolve })
  await page.route(oldSearch, async (route) => {
    try {
      const response = await route.fetch()
      await waitForRelease
      await route.fulfill({ response })
    } catch {
      // The page may have aborted this request while the response was held.
    } finally {
      finishOld()
    }
  })
  try {
    const oldRequest = page.waitForRequest((request) => oldSearch(new URL(request.url())))
    await search.fill('Project 01')
    await oldRequest
    await search.fill('Project 23')
    await expect(rows).toHaveCount(1)
    await expect(rows.first()).toContainText('Project 23')
  } finally {
    releaseOld()
  }
  await oldFinished
  await expect(rows.first()).toContainText('Project 23')
  await expect(page.getByText('Page 1 of 1')).toBeVisible()
})

test('list loading, retry, and responsive actions at tablet and mobile widths', async ({ page }) => {
  const userId = await createSession(page)
  await prisma.application.create({
    data: { userId, name: 'Mobile Application', description: 'Long text '.repeat(40) },
  })
  let releaseError
  const waitForError = new Promise((resolve) => { releaseError = resolve })
  const failList = async (route) => {
    await waitForError
    await route.fulfill({ status: 503, contentType: 'application/json', json: { error: { message: 'List temporarily unavailable.' } } })
  }
  await page.route(isApplicationList, failList)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(applicationPage)
  try {
    await expect(page.getByText('Loading applications…')).toBeVisible()
  } finally {
    releaseError()
  }
  await expect(page.getByRole('alert')).toContainText('List temporarily unavailable.')
  await page.unroute(isApplicationList, failList)
  await page.getByRole('button', { name: 'Retry', exact: true }).click()
  await expect(page.getByRole('button', { name: 'View Mobile Application', exact: true })).toBeVisible()

  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 844 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await openCreate(page)
    const dialog = page.getByRole('dialog', { name: 'Create application' })
    await expect(dialog.getByRole('button', { name: 'Create application' })).toBeVisible()
    const bounds = await dialog.boundingBox()
    expect(bounds.x).toBeGreaterThanOrEqual(0)
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width)
    await dialog.getByRole('button', { name: 'Cancel' }).click()
  }
})

test('protected access, expired-token recovery and application state cleanup on logout', async ({ page }) => {
  await page.goto(applicationPage)
  await expect(page).toHaveURL('/login')
  const userId = await createSession(page)
  await prisma.application.create({ data: { userId, name: 'Private Workspace' } })
  await page.goto(applicationPage)
  await expect(page.getByRole('button', { name: 'View Private Workspace' })).toBeVisible()
  await waitForExpiry(page)

  const expired = page.waitForResponse((response) => isApplicationList(new URL(response.url())) && response.status() === 401)
  const refreshed = page.waitForResponse((response) => response.url().endsWith('/auth/refresh') && response.status() === 200)
  const retried = page.waitForResponse((response) => isApplicationList(new URL(response.url())) && response.status() === 200)
  await page.getByLabel('Sort by').selectOption('name:asc')
  await Promise.all([expired, refreshed, retried])
  await expect(page.getByRole('button', { name: 'View Private Workspace' })).toBeVisible()

  await page.getByRole('button', { name: 'Profile menu for Applications Browser Test' }).click()
  await page.getByRole('button', { name: 'Log out', exact: true }).click()
  await expect(page).toHaveURL('/login')
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeEnabled()
  const stateIsClear = await page.evaluate(async () => {
    const { store } = await import('/src/redux/store.js')
    const { records, pagination, status, mutation } = store.getState().applications
    return records.length === 0 && pagination === null && status === 'idle' && mutation.status === 'idle'
  })
  expect(stateIsClear).toBe(true)
})
