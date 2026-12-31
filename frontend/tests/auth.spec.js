import { test, expect } from '@playwright/test'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'

const require = createRequire(import.meta.url)
const { prisma, disconnectDatabase } = require('../../backend/src/config/database.js')
const emails = []
const password = 'Browser-auth-test-123!'

test.afterAll(async () => {
  await prisma.user.deleteMany({ where: { email: { in: emails } } })
  await disconnectDatabase()
})

test.beforeEach(async ({ page }) => {
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error' && !/Failed to load resource:.*(400|401|409|503|ERR_FAILED)/.test(message.text())) errors.push(message.text())
  })
  page.on('close', () => expect(errors).toEqual([]))
})

async function register(page, email) {
  await page.goto('/register')
  await page.getByLabel('Full name').fill('Browser Test User')
  await page.getByLabel('Email address').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByLabel('Confirm password', { exact: true }).fill(password)
  await page.getByRole('checkbox').check()
  await page.getByRole('button', { name: 'Create account', exact: true }).click()
}

async function login(page, email) {
  await page.getByLabel('Email address').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).toHaveURL('/dashboard')
  await expect(page.getByRole('heading', { name: 'Welcome, Browser Test User' })).toBeVisible()
}

async function createSession(page) {
  const email = `browser-${randomUUID()}@example.test`
  emails.push(email)
  await register(page, email)
  await expect(page).toHaveURL('/login')
  await login(page, email)
  return email
}

async function waitForExpiry(page) {
  const expiresAt = await page.evaluate(async () => {
    const { store } = await import('/src/redux/store.js')
    const token = store.getState().auth.accessToken
    return JSON.parse(atob(token.split('.')[1])).exp
  })
  await expect.poll(() => page.evaluate(() => Date.now() / 1000)).toBeGreaterThan(expiresAt + 0.2)
}

test('registration, duplicate errors, login, protected routes, restoration and logout', async ({ page, context }) => {
  const email = `browser-${randomUUID()}@example.test`
  emails.push(email)
  await page.goto('/dashboard')
  await expect(page).toHaveURL('/login')
  await register(page, email)
  await expect(page).toHaveURL('/login')
  await expect(page.getByRole('status')).toContainText('Your account has been created')
  await register(page, email)
  await expect(page.getByRole('alert')).toContainText('already exists')
  await page.getByRole('link', { name: 'Sign in', exact: true }).click()
  await page.getByLabel('Email address').fill(email)
  await page.getByLabel('Password', { exact: true }).fill('wrong-password')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Invalid email or password')
  await login(page, email)
  const cookies = await context.cookies()
  expect(cookies.find((cookie) => cookie.name === 'notifyhub_refresh')?.httpOnly).toBe(true)
  const refreshes = []
  page.on('request', (request) => { if (request.url().endsWith('/auth/refresh')) refreshes.push(request) })
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Welcome, Browser Test User' })).toBeVisible()
  expect(refreshes.length).toBe(1)
  await page.goto('/login')
  await expect(page).toHaveURL('/dashboard')
  await page.goto('/register')
  await expect(page).toHaveURL('/dashboard')
  const storageIsEmpty = await page.evaluate(() => localStorage.length === 0 && sessionStorage.length === 0)
  expect(storageIsEmpty).toBe(true)
  await page.getByRole('button', { name: 'Profile menu for Browser Test User' }).click()
  await page.getByRole('button', { name: 'Log out', exact: true }).click()
  await expect(page).toHaveURL('/login')
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeEnabled()
  expect((await context.cookies()).some((cookie) => cookie.name === 'notifyhub_refresh')).toBe(false)
  await page.goto('/dashboard')
  await expect(page).toHaveURL('/login')
})

test('expired concurrent requests share one refresh and retry successfully', async ({ page }) => {
  await createSession(page)
  await waitForExpiry(page)
  let refreshes = 0
  page.on('request', (request) => { if (request.url().endsWith('/auth/refresh')) refreshes += 1 })
  const statuses = await page.evaluate(async () => {
    const { default: api } = await import('/src/services/api.js')
    return Promise.all([1, 2, 3].map(async () => (await api.get('/auth/me')).status))
  })
  expect(statuses).toEqual([200, 200, 200])
  expect(refreshes).toBe(1)
})

test('logout waits for a pending rotation and cannot be undone by its response', async ({ page, context }) => {
  await createSession(page)
  await waitForExpiry(page)
  let releaseRefresh
  const release = new Promise((resolve) => { releaseRefresh = resolve })
  let refreshArrived
  const arrived = new Promise((resolve) => { refreshArrived = resolve })
  await page.route('**/auth/refresh', async (route) => {
    const response = await route.fetch()
    refreshArrived()
    await release
    await route.fulfill({ response })
  })
  const pending = page.evaluate(async () => {
    const { default: api } = await import('/src/services/api.js')
    await api.get('/auth/me').catch(() => {})
  })
  await arrived
  const logoutResponse = page.waitForResponse('**/auth/logout')
  await page.getByRole('button', { name: 'Profile menu for Browser Test User' }).click()
  await page.getByRole('button', { name: 'Log out', exact: true }).click()
  await expect(page).toHaveURL('/login')
  releaseRefresh()
  await pending
  expect((await logoutResponse).status()).toBe(204)
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeEnabled()
  expect(await page.evaluate(async () => {
    const { store } = await import('/src/redux/store.js')
    return store.getState().auth.accessToken === null && store.getState().auth.user === null
  })).toBe(true)
  expect((await context.cookies()).some((cookie) => cookie.name === 'notifyhub_refresh')).toBe(false)
})

test('backend unavailability clears restoration and shows actionable form errors', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route('http://localhost:3001/**', (route) => route.abort('failed'))
  await page.goto('/dashboard')
  await expect(page).toHaveURL('/login')
  await expect(page.getByRole('alert')).toContainText('Unable to reach NotifyHub')
  await page.getByLabel('Email address').fill('offline@example.test')
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Unable to reach NotifyHub')
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeEnabled()
  await page.getByRole('link', { name: 'Sign up' }).click()
  await page.getByLabel('Full name').fill('Offline Test')
  await page.getByLabel('Email address').fill('offline@example.test')
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByLabel('Confirm password', { exact: true }).fill(password)
  await page.getByRole('checkbox').check()
  await page.getByRole('button', { name: 'Create account', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Unable to reach NotifyHub')
  await expect(page.getByRole('button', { name: 'Create account', exact: true })).toBeEnabled()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})

test('failed refresh clears authentication without an infinite retry loop', async ({ page }) => {
  const email = await createSession(page)
  await prisma.user.update({ where: { email }, data: { isActive: false } })
  let refreshes = 0
  page.on('request', (request) => { if (request.url().endsWith('/auth/refresh')) refreshes += 1 })
  const failed = await page.evaluate(async () => {
    const { default: api } = await import('/src/services/api.js')
    return api.get('/auth/me').then(() => false, () => true)
  })
  expect(failed).toBe(true)
  expect(refreshes).toBe(1)
  await expect(page).toHaveURL('/login')
})
