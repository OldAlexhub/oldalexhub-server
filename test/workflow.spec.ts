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
  const { User, initialize, Lead, Contact, Notification } = await import('../models/index')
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
    const click = async (name: string) => page.getByRole('button', { name, exact: true }).click()
    const fill = async (label: string, value: string) =>
      page.getByLabel(label, { exact: true }).fill(value)
    await login('admin')
    await expect(page.getByText('Who are you working with?')).toBeVisible()
    await click('Add lead')
    await fill('Company name', 'Private referral')
    await fill('Contact name', 'Owner')
    await fill('Business email', 'referral@example.test')
    await fill('Follow-up date', '2026-01-02')
    await fill('Private note', 'Respond to referral')
    await click('Save lead')
    await expect(page.getByText(/Respond to referral/)).toBeVisible()
    expect(await Contact.countDocuments()).toBe(1)
    expect(await Notification.countDocuments()).toBe(0)
    await click('Dashboard')
    await expect(page.getByText('Lead follow-up')).toBeVisible()
    await click('Create an invoice')
    await page
      .getByRole('combobox', { name: 'Organization', exact: true })
      .selectOption({ label: 'Private referral' })
    await click('Create project')
    await fill('Project name', 'Scheduling')
    await click('Save project')
    await fill('Invoice name', 'Deposit')
    await page.locator('input[name="amount"]').fill('350')
    await click('Save invoice')
    await click('Record payment')
    await fill('Payment name', 'Deposit received')
    await page.locator('input[name="amount"]').fill('200')
    await click('Save payment')
    await expect(page.getByText(/Deposit received ·/)).toBeVisible()
    await click('Dashboard')
    await expect(page.getByText('$150.00', { exact: true })).toBeVisible()
    await page.reload()
    await expect(page.getByText('$150.00', { exact: true })).toBeVisible()
    await page
      .locator('.rail summary')
      .filter({ hasText: 'Customers' })
      .evaluate((el) => {
        ;(el.parentElement as HTMLDetailsElement).open = true
      })
    await click('Contacts')
    await click('Edit contact')
    await fill('Job title', 'Director')
    await click('Save contact')
    await expect(page.getByText(/Director ·/)).toBeVisible()
    await click('Sign out')
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
    await page.goto('/start')
    await page.locator('select[name=eligibility]').selectOption('None of the above')
    await page.getByLabel('Company name').fill('Local business')
    await page.getByLabel('Industry').fill('Retail')
    await page.getByLabel('Company size').fill('8')
    await page.getByLabel('Full name').fill('Tester')
    await page.getByLabel('Business email').fill('client@example.test')
    await page.getByLabel('What’s slowing you down?').fill('Manual billing')
    await page.getByRole('checkbox').check()
    await click('Request a free consultation')
    await expect(page.getByText('Thanks for reaching out.')).toBeVisible()
    await login('admin')
    await click('Leads')
    await click('Local business')
    await expect(page.getByText('Manual billing')).toBeVisible()
    await page.locator('select[name=stage]').selectOption('Qualified')
    await click('Save changes')
    await click('Create discovery link')
    const invitation = await page.getByLabel(/Private link for/).inputValue()
    await click('Sign out')
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
    await page.goto(invitation)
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
    const org = (await Lead.findOne({ createdBy: 'inquiry' }).orFail()).org
    await User.create({
      email: 'client@example.test',
      name: 'Test client',
      role: 'client',
      org,
      password,
    })
    async function login(role: string) {
      await page.goto('/portal')
      await expect(page.locator('input[name="code"]')).toHaveCount(0)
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
    await click('Draft proposal')
    await expect(page.getByRole('combobox', { name: 'Scenario', exact: true })).toHaveValue(
      /^[a-f0-9]{24}$/,
    )
    await page.locator('summary').filter({ hasText: 'Settings' }).click()
    await click('Pricing policies')
    await fill('Development margin (%)', '42')
    await click('Preview and check readiness')
    await expect(page.getByText(/items to review/)).toBeVisible()
    await expect(page.getByText(/Customer preview · Small/)).toBeVisible()
    await click('Save as draft')
    await expect(page.getByText(/Publication blocked/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Approve and publish' })).toHaveCount(0)
    await expect(page.getByText(/v2 · Draft/)).toBeVisible()
    await click('Sign out')
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
    await login('client')
    await click('Documents')
    await page.locator('summary').filter({ hasText: 'Discovery' }).click()
    await expect(page.getByText('Duplicate entry')).toBeVisible()
    await click('Messages')
    await page.getByLabel('Subject').fill('Need a report')
    await page.getByLabel('Details').fill('Monthly invoices')
    await click('Submit request')
    await expect(page.getByText('Need a report')).toBeVisible()
    // This policy exists only in the isolated MongoDB created by this test.
    const { Config } = await import('../models/index')
    const { reviewed } = await import('./pricingFixture')
    await Config.create({
      version: 3,
      state: 'Published',
      policy: reviewed(),
      effective: new Date(),
      createdBy: 'test',
    })
    await page.goto('/pricing')
    await expect(page.locator('.priceSummary')).toContainText('Policy v3')
    const response = page.waitForResponse(
      (r) =>
        r.url().endsWith('/api/public/pricing/estimate') &&
        r.request().postDataJSON().investment === 20000,
    )
    await fill('Development investment ($)', '20000')
    const estimate = await (await response).json()
    expect(estimate.preview).toBe(false)
    expect(estimate.options[2].comparison[9].cost).toBe(55880)
    await expect(page.locator('#project table')).toContainText('$5,500')
    await expect(page.locator('#investment')).toContainText('$55,880')
    const [pdf] = await Promise.all([page.waitForEvent('download'), click('Download estimate')])
    expect(pdf.suggestedFilename()).toBe(estimate.reference + '.pdf')
    expect(errors).toEqual([])
  } finally {
    server.close()
    await mongoose.disconnect()
    await db.stop()
  }
})
