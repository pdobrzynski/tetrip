// Login screen - locators, type/clear, value assertions.
// Targets the tetrip reference test app (com.tetrip.testapp).

import { makeTest, expect } from '@tetrip/client/fixtures'

// Every test starts from a fresh app: its data cleared, so it opens logged out
// whatever an earlier test did.
const test = makeTest({
  reset: async (device) => {
    await device.resetApp('com.tetrip.testapp')
    await device.getById('input_email').waitFor({ timeout: 15_000 })
  },
})

test('email field is visible', async ({ device }) => {
  await expect(device.getById('input_email')).toBeVisible()
}, 30_000)

test('Log in button is found by visible text', async ({ device }) => {
  await expect(device.getByText('Log in')).toBeVisible()
}, 30_000)

test('typing fills the email field', async ({ device }) => {
  await device.getById('input_email').type('user@tetrip.test')
  await expect(device.getById('input_email')).toHaveText('user@tetrip.test')
}, 30_000)

test('clearText empties the field', async ({ device }) => {
  const email = device.getById('input_email')
  await email.type('user@tetrip.test')
  await email.clearText()
  await expect(email).toHaveText('')
}, 30_000)

test('wrong credentials shows an error', async ({ device }) => {
  await device.getById('input_email').type('wrong@user.com')
  await device.getById('input_password').type('badpassword')
  await device.getById('btn_login').tap()
  await expect(device.getById('label_error')).toContainText('Invalid credentials', { timeout: 5_000 })
}, 30_000)

test('login button is disabled until both fields are filled', async ({ device }) => {
  await expect(device.getById('btn_login')).toBeDisabled()
  await device.getById('input_email').type('user@tetrip.test')
  await expect(device.getById('btn_login')).toBeDisabled()
  await device.getById('input_password').type('password123')
  await expect(device.getById('btn_login')).toBeEnabled()
}, 30_000)
