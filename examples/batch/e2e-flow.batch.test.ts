/**
 * Login flow - end-to-end test (batch edition)
 * Uses device.batch() wherever semantically valid (no assertions mid-chain).
 *
 * Run:  pnpm tetrip:run examples/batch/e2e-flow.batch.test.ts
 * Prereq: pnpm tetrip:connect (daemon running, port 7777 forwarded)
 */

import { makeTest, expect } from '../../packages/client/src/fixtures'
import type { Device } from '../../packages/client/src/Device'
import { APP, openLogin } from '../support/app'

// Each test starts on the login screen of a freshly started app.
const test = makeTest({ scope: 'file', verbose: true, reset: openLogin })

// Logs in with a single batch; resolves on the dashboard.
async function login(device: Device) {
  await device
    .batch()
    .typeInto(device.getById('input_email'), 'user@tetrip.test')
    .typeInto(device.getById('input_password'), 'password123')
    .tap(device.getById('btn_login'))
    .waitVisible(device.getByContentDesc('Dashboard screen'), 10_000)
    .run()
}

// Cannot batch: assertions are interleaved between every action.
test('login button is disabled until both fields are filled', async ({ device }) => {
  const loginBtn = device.getById('btn_login')
  const emailInput = device.getById('input_email')
  const passwordInput = device.getById('input_password')

  await expect(loginBtn).toBeDisabled()

  await emailInput.type('user@tetrip.test')
  await expect(loginBtn).toBeDisabled()

  await passwordInput.type('password123')
  await expect(loginBtn).toBeEnabled()
}, 20_000)

// 2 types + 1 tap collapse from ~6 RPCs to 1.
test('shows "Invalid credentials" for a bad login', async ({ device }) => {
  const loginBtn = device.getById('btn_login')
  const errorText = device.getByText('Invalid credentials')

  await expect(loginBtn).toBeVisible()

  await device
    .batch()
    .typeInto(device.getById('input_email'), 'bad@user.com')
    .typeInto(device.getById('input_password'), 'wrongpassword')
    .tap(loginBtn)
    .run()

  await expect(errorText).toBeVisible({ timeout: 10_000 })
  await expect(loginBtn).toBeVisible()
}, 30_000)

// 2 types + tap + daemon-side spinner wait collapse from ~10 RPCs to 1.
test('navigates to dashboard on valid login', async ({ device }) => {
  const loginBtn = device.getById('btn_login')
  const spinner = device.getById('spinner_login')
  const dashboard = device.getByContentDesc('Dashboard screen')

  await expect(loginBtn).toBeVisible()

  await device
    .batch()
    .typeInto(device.getById('input_email'), 'user@tetrip.test')
    .typeInto(device.getById('input_password'), 'password123')
    .tap(loginBtn)
    // The spinner shows for ~200ms - too short to reliably observe appearing, so
    // wait for it to be gone and the dashboard to be up instead.
    .waitHidden(spinner, 5_000)
    .waitVisible(dashboard, 10_000)
    .run()

  await expect(dashboard).toBeVisible({ timeout: 5_000 })
  await expect(loginBtn).toBeHidden()
}, 30_000)

test('auto-waits for tick counter increase', async ({ device }) => {
  await login(device)
  const tickCounter = device.getById('label_counter')

  await expect(tickCounter).toBeVisible()
  await expect(tickCounter).toContainText('4')
}, 30_000)

// Navigate to gestures screen + wait for landmark in one shot.
// dragTo and longPress stay individual - each depends on the previous action's result.
test('performs action in gestures', async ({ device }) => {
  const dragBox = device.getById('draggable_box')
  const dropBox = device.getByText('Drop here')
  const holdMeButton = device.getById('btn_long_press')
  const longPressLabel = device.getById('label_long_press_state')
  const droppedLabel = device.getById('label_dropped')

  await login(device)
  await device.batch().tap(device.getByText('Gestures screen')).waitVisible(dragBox, 5_000).run()

  await dragBox.dragTo(dropBox)
  await expect(droppedLabel).toBeVisible()

  await holdMeButton.longPress()
  await expect(longPressLabel).toHaveText('Long pressed!', { timeout: 3_000 })
}, 30_000)

// Navigate to perms screen in one batch, then answer the camera dialog.
test('wait for permission and allow camera', async ({ device }) => {
  const cameraPermissionBtn = device.getById('btn_request_camera')

  // Clear data and grants so the dialog is guaranteed to appear.
  await device.resetApp(APP)
  await login(device)
  await device.batch().tap(device.getByText('Perms')).waitVisible(cameraPermissionBtn, 5_000).run()

  const [dialog] = await Promise.all([device.waitForPermission('camera'), cameraPermissionBtn.tap()])
  await dialog.allow()
  await expect(device.getById('label_camera_state')).toHaveText('granted')
}, 60_000)

// Navigate to list screen + scroll to last item.
test('auto-scrolls in list screen', async ({ device }) => {
  const lastListItem = device.getByText('Item 20')
  const contentOfLastItem = device.getByText('Content for item_19')

  await login(device)
  await device.batch().tap(device.getByText('List screen')).waitVisible(device.getById('list_items'), 5_000).run()

  await lastListItem.tap({ scrollIntoView: true })
  await expect(contentOfLastItem).toBeVisible()
}, 30_000)
