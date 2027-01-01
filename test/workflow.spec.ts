import { test, expect } from '@playwright/test'
import mongoose from 'mongoose'
import { MongoMemoryServer } from 'mongodb-memory-server-core'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
test('discovery, admin pricing, client support and logout in an isolated database', async ({
  page,
}) => {
  test.setTimeout(120000)
  page.setDefaultTimeout(10000)
  process.env.NODE_ENV = 'test'
  const { app } = await import('../app')
  const { hashPassword } = await import('../middleware/security')
  const { User, initialize, Lead } = await import('../models/index')
  const db = await MongoMemoryServer.create({ binary: { version: '8.0.16' } })
  await mongoose.connect(db.getUri())
  await initialize()
  const pass = randomUUID()
  const password = await hashPassword(pass)
  const { syncAdministrator } = await import('../services/administrator')
  await syncAdministrator({ ADMIN_USERNAME: 'test-manager', ADMIN_PASSWORD: pass })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    await page.route('**/api/**', async (route) => {
      const url = new URL(route.request().url())
      const response = await route.fetch({
        url:
          'http://127.0.0.1:' + (server.address() as AddressInfo).port + url.pathname + url.search,
      })
      await route.fulfill({ response })
    })
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto('/start')
    const click = async (name: string) => page.getByRole('button', { name, exact: true }).click()
    await page.getByLabel('Company name').fill('Local business')
    await page.getByLabel('Industry').selectOption('Retail')
    await page.getByLabel('Number of employees').fill('8')
    await page.getByLabel('Number of locations').fill('1')
    await click('Continue')
    await page.getByLabel('What is going wrong?').fill('Duplicate entry')
    await click('Continue')
    await page.getByLabel('What would a better day look like?').fill('Faster billing')
    await click('Continue')
    await click('Continue')
    await page.getByLabel('Full name').fill('Tester')
    await page.getByLabel('Business email').fill('client@example.test')
    await page.getByRole('checkbox').check()
    await click('Submit discovery')
    await expect(page.getByText('Discovery received')).toBeVisible()
    const org = (await Lead.findOne().orFail()).org
    await User.create({
      email: 'client@example.test',
      name: 'Test client',
      role: 'client',
      org,
      password,
    })
    async function login(role: string) {
      await page.goto('/portal')
      await page
        .getByLabel('Username or email', { exact: true })
        .fill(role === 'admin' ? 'test-manager' : 'client@example.test')
      await page.getByLabel('Password', { exact: true }).fill(pass)
      await click('Sign in')
      await expect(page).toHaveURL(role === 'admin' ? /\/admin$/ : /\/portal$/)
    }
    await login('admin')
    await click('Leads')
    await click('Local business')
    await expect(page.getByText('Duplicate entry')).toBeVisible()
    await click('Pricing Intelligence')
    await page.getByRole('combobox', { name: 'Organization' }).selectOption(org)
    await click('Import discovery answers')
    await page.getByLabel('Scenario name').fill('Estimate')
    await page.getByLabel('Frontend', { exact: true }).fill('24')
    await page.getByLabel('Project scope').fill('Billing')
    await click('Save scenario')
    await expect(page.getByText('Simulate with current policy')).toBeVisible()
    await click('Sign out')
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
    await login('client')
    await click('Discovery')
    await expect(page.getByText('Duplicate entry')).toBeVisible()
    await click('Support Tickets')
    await page.getByLabel('Subject').fill('Need a report')
    await page.getByLabel('Details').fill('Monthly invoices')
    await click('Submit request')
    await expect(page.getByText('Need a report')).toBeVisible()
    expect(errors).toEqual([])
  } finally {
    server.close()
    await mongoose.disconnect()
    await db.stop()
  }
})
