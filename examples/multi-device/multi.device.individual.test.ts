import { makeTest, expect } from '../../packages/client/src/fixtures'
import { login, openLogin } from '../support/app'

// Each test starts with both devices on the login screen of a freshly started app.
const test = makeTest({
  devices: ['sender', 'receiver'] as const,
  reset: async ({ sender, receiver }) => {
    await Promise.all([openLogin(sender), openLogin(receiver)])
  },
})

test('multi-device login', async ({ sender, receiver }) => {
  await sender.getById('input_email').type('user@tetrip.test')
  await receiver.getById('input_email').type('user@tetrip.test')
  await sender.getById('input_password').type('password123')
  await receiver.getById('input_password').type('password123')
  await sender.getById('btn_login').tap()
  await receiver.getById('btn_login').tap()
  await sender.getByContentDesc('Dashboard screen').waitFor({ state: 'visible', timeout: 10_000 })
  await receiver.getByContentDesc('Dashboard screen').waitFor({ state: 'visible', timeout: 10_000 })
})

test('multi-device forms screen', async ({ sender, receiver }) => {
  await Promise.all([login(sender), login(receiver)])
  await sender.getByContentDesc('Go to Forms screen').tap()
  await receiver.getByContentDesc('Go to Forms screen').tap()
  await sender.getById('screen_forms').waitFor({ state: 'visible', timeout: 5_000 })
  await receiver.getById('screen_forms').waitFor({ state: 'visible', timeout: 5_000 })
})
