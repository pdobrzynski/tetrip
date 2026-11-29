/**
 * Real push messages through Firebase Cloud Messaging
 *
 * Run:  TETRIP_FCM_SERVICE_ACCOUNT=path/to/key.json pnpm tetrip:run examples/individual/push.individual.test.ts
 * Prereq: pnpm tetrip:connect; an emulator image with Google Play services; testapp
 *         built with FCM (`gradlew assembleDebug -Pfcm=true`, needs app/google-services.json)
 *
 * The app sends its FCM token to its backend - here tetrip's mock server -
 * like a real app would; the test reads it from there and sends real messages
 * to the device. Every test skips when FCM is not set up on this machine.
 */

import { makeTest, expect } from '../../packages/client/src/fixtures'
import type { Device } from '../../packages/client/src/Device'
import { APP, closeSystemAnrs, openScreen } from '../support/app'

const test = makeTest({
  api: true,
  reset: async (device) => {
    await closeSystemAnrs(device)
    await device.resetApp(APP, { permissions: ['android.permission.POST_NOTIFICATIONS'] })
    await device.getById('input_email').waitFor({ timeout: 15_000 })
  },
})

/** Logs in, turns push on and returns the token the app registered with its backend. */
async function enablePush(device: Device): Promise<string> {
  await device.route('POST /login', { json: { token: 't-123' } })
  await device.route('POST /push-token', { status: 204 })
  await device.getById('input_email').type('user@tetrip.test')
  await device.getById('input_password').type('password123')
  await device.getById('btn_login').tap()
  await device.getByContentDesc('Dashboard screen').waitFor({ timeout: 10_000 })
  await openScreen(device, 'Go to Notifications screen', 'screen_notifications')

  await device.getById('btn_enable_push').tap()
  const token = await device.waitForFcmToken()
  await expect(device.getById('label_push_state')).toHaveText('Push: registered')
  return token
}

test('the app registers its push token with the backend', async ({ device, skip }) => {
  if (!device.supports('push.fcm')) skip('FCM is not set up (see the file header)')
  const token = await enablePush(device)

  const [req] = device.requests().filter((r) => r.path === '/push-token')
  expect(req!.headers.authorization).toBe('Bearer t-123')
  expect(token.length).toBeGreaterThan(100)
}, 60_000)

test('a notification message in the background opens the order', async ({ device, skip }) => {
  if (!device.supports('push.fcm')) skip('FCM is not set up (see the file header)')
  const token = await enablePush(device)
  await device.background()

  await device.sendPush({
    token,
    title: 'Order shipped',
    body: 'Your order #3 is on its way',
    channel: 'orders',
    data: { deeplink: 'tetrip://detail/3' },
  })
  await device.waitForNotification(APP, 'Order shipped', { timeout: 30_000 })
  await device.openNotifications()
  await device.getByText('Order shipped').tap()

  await expect(device.getById('screen_detail')).toHaveText('Detail: 3')
}, 90_000)

test('a data message in the foreground shows the in-app banner', async ({ device, skip }) => {
  if (!device.supports('push.fcm')) skip('FCM is not set up (see the file header)')
  const token = await enablePush(device)

  await device.sendPush({ token, data: { title: 'Flash sale', text: '20% off today' } })

  await expect(device.getById('push_banner')).toHaveText('Flash sale: 20% off today', { timeout: 30_000 })
}, 90_000)
