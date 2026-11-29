/**
 * Notifications - posting, the shade, channels, the notification permission
 *
 * Run:  pnpm tetrip:run examples/individual/notifications.individual.test.ts
 * Prereq: pnpm tetrip:connect, testapp debug build installed
 *
 * The testapp's debug build has a receiver that posts the app's own
 * notifications on request (`device.broadcast()`); the open shade is part of
 * the tree, so normal locators find its notifications.
 */

import { makeTest, expect } from '../../packages/client/src/fixtures'
import type { Device } from '../../packages/client/src/Device'
import { APP, openAt, openScreen } from '../support/app'

const POST_NOTIFICATION = 'com.tetrip.testapp.debug.POST_NOTIFICATION'
const NOTIFICATIONS = 'android.permission.POST_NOTIFICATIONS'

// Each test starts with no notifications and the permission granted, on the dashboard.
const test = makeTest({
  reset: async (device) => {
    await startOnDashboard(device, [NOTIFICATIONS])
  },
})

/** Clears the app's data (and notifications) and starts it on the dashboard with `permissions`. */
async function startOnDashboard(device: Device, permissions: string[] = []): Promise<void> {
  await device.resetApp(APP, { permissions, launch: false })
  await openAt(device, 'dashboard', 'screen_dashboard')
}

async function openNotificationsScreen(device: Device): Promise<void> {
  await openScreen(device, 'Go to Notifications screen', 'screen_notifications')
}

test('tapping a notification in the shade opens its deep link', async ({ device }) => {
  await device.broadcast(APP, POST_NOTIFICATION, {
    title: 'Order shipped',
    text: 'Your order #3 is on its way',
    deeplink: 'tetrip://detail/3',
  })

  await device.openNotifications()
  await device.getByText('Order shipped').tap()

  await expect(device.getById('screen_detail')).toHaveText('Detail: 3')
}, 30_000)

test('each channel has its own importance', async ({ device }) => {
  await device.broadcast(APP, POST_NOTIFICATION, { title: 'Order shipped', channel: 'orders' })
  await device.broadcast(APP, POST_NOTIFICATION, { title: '20% off today', channel: 'promos' })
  await device.waitForNotification(APP, '20% off today')

  const posted = await device.listNotifications(APP)
  expect(posted).toHaveLength(2)
  expect(posted.find((n) => n.channel === 'orders')).toMatchObject({ title: 'Order shipped', importance: 'high' })
  expect(posted.find((n) => n.channel === 'promos')).toMatchObject({ title: '20% off today', importance: 'low' })
}, 30_000)

test('the app posts a notification from its own button', async ({ device }) => {
  await openNotificationsScreen(device)
  await device.getById('btn_post_order').tap()

  const notification = await device.waitForNotification(APP, 'Order shipped')
  expect(notification.text).toBe('Your order #3 is on its way')
  await expect(device.getById('label_posted')).toHaveText('Notification posted')
}, 30_000)

test('without the permission nothing is posted', async ({ device, skip }) => {
  if (device.info.sdkInt < 33) skip('notifications need no permission before Android 13')
  await startOnDashboard(device)
  await openNotificationsScreen(device)
  await expect(device.getById('label_notifications_state')).toHaveText('Notifications: blocked')

  await device.getById('btn_post_order').tap()

  await expect(device.getById('label_posted')).toHaveText('Notification not posted (notifications blocked)')
  expect(await device.listNotifications(APP)).toEqual([])
}, 30_000)

test('allowing the permission from the app', async ({ device, skip }) => {
  if (device.info.sdkInt < 33) skip('notifications need no permission before Android 13')
  await startOnDashboard(device)
  await openNotificationsScreen(device)

  const [dialog] = await Promise.all([
    device.waitForPermission('notifications'),
    device.getById('btn_request_notifications').tap(),
  ])
  await dialog.allow()

  await expect(device.getById('label_notifications_state')).toHaveText('Notifications: allowed')
}, 30_000)

test('clearing removes the app’s notifications', async ({ device }) => {
  await device.broadcast(APP, POST_NOTIFICATION, { title: 'Order shipped' })
  await device.waitForNotification(APP, 'Order shipped')

  await device.clearNotifications(APP)

  expect(await device.listNotifications(APP)).toEqual([])
}, 30_000)
