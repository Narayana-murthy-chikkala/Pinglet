import { test, expect } from '@playwright/test'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'

const require = createRequire(import.meta.url)
const { prisma, disconnectDatabase } = require('../../backend/src/config/database.js')
const emails = []
const pages = [
  ['Dashboard', '/dashboard'],
  ['Notifications', '/dashboard/notifications'],
  ['Templates', '/dashboard/templates'],
  ['Campaigns', '/dashboard/campaigns'],
  ['Scheduled Notifications', '/dashboard/scheduled'],
  ['Applications', '/dashboard/applications'],
  ['API Keys', '/dashboard/api-keys'],
  ['API Documentation', '/dashboard/api-docs'],
  ['Providers', '/dashboard/providers'],
  ['Queues', '/dashboard/queues'],
  ['Workers', '/dashboard/workers'],
  ['Delivery Logs', '/dashboard/delivery-logs'],
  ['Analytics', '/dashboard/analytics'],
  ['Settings', '/dashboard/settings'],
]

test.afterAll(async () => {
  await prisma.user.deleteMany({ where: { email: { in: emails } } })
  await disconnectDatabase()
})

const browserErrors = new WeakMap()
test.beforeEach(async ({ page }) => {
  const errors = []
  browserErrors.set(page, errors)
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error' && !/Failed to load resource:.*401/.test(message.text())) errors.push(message.text())
  })
})
test.afterEach(async ({ page }) => { expect(browserErrors.get(page)).toEqual([]) })

async function authenticate(page) {
  const email = `layout-${randomUUID()}@example.test`
  const password = 'Layout-browser-test-123!'
  emails.push(email)
  const registration = await page.request.post('http://localhost:3001/api/v1/auth/register', {
    data: { fullName: 'Layout Test User', email, password },
  })
  expect(registration.status()).toBe(201)
  const login = await page.request.post('http://localhost:3001/api/v1/auth/login', {
    headers: { Origin: 'http://localhost:5174' }, data: { email, password },
  })
  expect(login.status()).toBe(200)
  await page.goto('/dashboard')
  await expect(page.getByRole('heading', { name: 'Welcome, Layout Test User' })).toBeVisible()
  return email
}

test('desktop navigation, collapse, nested reload, profile settings and logout', async ({ page, context }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  const email = await authenticate(page)
  const sidebar = page.locator('#desktop-sidebar')
  const navigation = sidebar.getByRole('navigation', { name: 'Dashboard navigation' })
  await expect(navigation.getByRole('link')).toHaveCount(14)
  for (const group of ['Overview', 'Notification Management', 'Developer', 'Infrastructure', 'Insights', 'Account']) {
    await expect(navigation.getByRole('heading', { name: group, exact: true })).toBeVisible()
  }
  for (const [title, path] of pages) {
    const link = navigation.getByRole('link', { name: title, exact: true })
    await expect(link).toHaveAttribute('href', path)
    await link.click()
    await expect(page).toHaveURL(path)
    await expect(link).toHaveAttribute('aria-current', 'page')
    await expect(link).toHaveClass(/bg-blue-50/)
    await expect(navigation.locator('[aria-current="page"]')).toHaveCount(1)
    await expect(page.locator('header')).toContainText(title)
    if (path !== '/dashboard') {
      await expect(page.getByRole('main').getByRole('heading', { name: title, exact: true })).toBeVisible()
      if (path === '/dashboard/applications') {
        await expect(page.getByRole('button', { name: 'Create application' }).first()).toBeVisible()
      } else if (path === '/dashboard/api-keys') {
        await expect(page.getByRole('heading', { name: 'No applications yet' })).toBeVisible()
      } else {
        await expect(page.getByRole('main')).toContainText('This feature is not yet available.')
      }
      await expect(page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Dashboard', exact: true })).toHaveAttribute('href', '/dashboard')
    }
  }
  await page.getByRole('button', { name: 'Collapse sidebar' }).click()
  await expect(sidebar).toHaveCSS('width', '80px')
  const collapsedLink = navigation.getByRole('link', { name: 'Applications', exact: true })
  await expect(collapsedLink).toHaveAttribute('title', 'Applications')
  await collapsedLink.click()
  await expect(page).toHaveURL('/dashboard/applications')
  await expect(collapsedLink).toHaveAttribute('aria-current', 'page')
  await page.getByRole('button', { name: 'Expand sidebar' }).click()
  await expect(sidebar).toHaveCSS('width', '256px')

  await page.goto('/dashboard/api-docs')
  await expect(page.getByRole('main').getByRole('heading', { name: 'API Documentation', exact: true })).toBeVisible()
  const profile = page.getByRole('button', { name: 'Profile menu for Layout Test User' })
  await expect(profile).toContainText('LT')
  await profile.click()
  await expect(page.getByText(email, { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(profile).toBeFocused()
  await expect(page.getByRole('link', { name: 'Account settings' })).toBeHidden()
  await profile.click()
  await page.getByRole('main').getByRole('heading').click()
  await expect(profile).toHaveAttribute('aria-expanded', 'false')
  await profile.click()
  await page.getByRole('link', { name: 'Account settings' }).click()
  await expect(page).toHaveURL('/dashboard/settings')
  await expect(profile).toHaveAttribute('aria-expanded', 'false')
  await page.screenshot({ path: testInfo.outputPath('dashboard-desktop.png') })
  await profile.click()
  await page.getByRole('button', { name: 'Log out', exact: true }).click()
  await expect(page).toHaveURL('/login')
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeEnabled()
  expect((await context.cookies()).some((cookie) => cookie.name === 'notifyhub_refresh')).toBe(false)
})

test('tablet and mobile drawer navigation, Escape, backdrop and resize', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 768, height: 1024 })
  await authenticate(page)
  const drawer = page.getByRole('dialog', { name: 'Workspace navigation' })
  const toggle = page.getByRole('button', { name: 'Open sidebar', exact: true })
  for (const width of [768, 390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await expect(page.locator('#desktop-sidebar')).toBeHidden()
    await toggle.click()
    await expect(drawer).toBeVisible()
    await expect(page.locator('body')).toHaveCSS('overflow', 'hidden')
    await page.keyboard.press('Tab')
    expect(await drawer.evaluate((element) => element.contains(document.activeElement))).toBe(true)
    await drawer.getByRole('link', { name: 'Scheduled Notifications', exact: true }).click()
    await expect(page).toHaveURL('/dashboard/scheduled')
    await expect(drawer).toBeHidden()
    await expect(page.locator('body')).not.toHaveCSS('overflow', 'hidden')
    await expect(page.getByRole('main').getByRole('heading', { name: 'Scheduled Notifications' })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await toggle.click()
    await page.keyboard.press('Escape')
    await expect(drawer).toBeHidden()
    await expect(toggle).toBeFocused()
    await toggle.click()
    await drawer.getByRole('button', { name: 'Close sidebar' }).click()
    await expect(drawer).toBeHidden()
    await toggle.click()
    await page.mouse.click(width - 5, 300)
    await expect(drawer).toBeHidden()
  }
  await toggle.click()
  await page.screenshot({ path: testInfo.outputPath('dashboard-mobile.png') })
  await page.setViewportSize({ width: 1280, height: 900 })
  await expect(drawer).toBeHidden()
  await expect(page.locator('#desktop-sidebar')).toBeVisible()
  await expect(page.locator('body')).not.toHaveCSS('overflow', 'hidden')
})

test('every dashboard URL is protected and the public navigation is preserved', async ({ page }) => {
  for (const [, path] of pages) {
    await page.goto(path)
    await expect(page).toHaveURL('/login')
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
    await expect(page.getByRole('navigation', { name: 'Dashboard navigation' })).toBeHidden()
  }
  await page.goto('/')
  const publicNavigation = page.getByRole('navigation', { name: 'Main navigation' })
  for (const title of ['Home', 'Features', 'How it works', 'Developers']) {
    await expect(publicNavigation.getByRole('link', { name: title, exact: true })).toBeVisible()
  }
  await expect(page.getByRole('heading', { name: 'One API. Every Notification Channel.' })).toBeVisible()
})
