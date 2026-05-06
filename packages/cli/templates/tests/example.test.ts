import { test, expect } from '@moblight/client/fixtures'

const APP_ID = 'com.example.app'

test('app launches and shows the home screen', async ({ device }) => {
  await device.launchApp(APP_ID)

  await expect(device.getById('home_screen')).toBeVisible()
}, 30_000)

test.skip('user can sign in', async ({ device }) => {
  await device.launchApp(APP_ID)

  await device.getById('input_email').type('qa@example.com')
  await device.getById('input_password').type('hunter2')
  await device.getById('btn_login').tap()

  await expect(device.getByText('Welcome')).toBeVisible({ timeout: 5_000 })
}, 30_000)
