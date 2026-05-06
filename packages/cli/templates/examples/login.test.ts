// Login screen — locators, type/clear, value assertions.
// Targets the moblight reference test app (com.nova.testapp).

import { makeTest, expect } from '@moblight/client/fixtures'

const test = makeTest({
  reset: async (device) => {
    await device.launchActivity('com.nova.testapp/com.nova.testapp.MainActivity')
    await device.getById('input_email').waitFor({ state: 'visible', timeout: 10_000 })
  },
})

test('email field is visible', async ({ device }) => {
  await expect(device.getById('input_email')).toBeVisible()
}, 15_000)

test('Log in button is found by visible text', async ({ device }) => {
  await expect(device.getByText('Log in')).toBeVisible()
}, 15_000)

test('typing fills the email field', async ({ device }) => {
  await device.getById('input_email').type('user@nova.test')
  await expect(device.getById('input_email')).toHaveValue('user@nova.test')
}, 15_000)

test('clearText empties the field', async ({ device }) => {
  const email = device.getById('input_email')
  await email.type('user@nova.test')
  await email.clearText()
  await expect(email).toHaveValue('')
}, 20_000)

test('wrong credentials shows an error', async ({ device }) => {
  await device.getById('input_email').type('wrong@user.com')
  await device.getById('input_password').type('badpassword')
  await device.getById('btn_login').tap()
  await expect(device.getById('label_error')).toContainText('Invalid credentials', { timeout: 5_000 })
}, 20_000)

test('login button is disabled until both fields are filled', async ({ device }) => {
  await expect(device.getById('btn_login')).toBeDisabled()
  await device.getById('input_email').type('user@nova.test')
  await expect(device.getById('btn_login')).toBeDisabled()
  await device.getById('input_password').type('password123')
  await expect(device.getById('btn_login')).toBeEnabled()
}, 20_000)
