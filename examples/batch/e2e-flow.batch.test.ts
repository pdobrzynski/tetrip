/**
 * Login flow — end-to-end test (batch edition)
 * Uses device.batch() wherever semantically valid (no assertions mid-chain).
 *
 * Run:  npx vitest run examples/e2e-flow.batch.test.ts
 * Prereq: mob connect (daemon running, port 7777 forwarded)
 */

import { makeTest } from '../../packages/client/src/fixtures'
import { expect } from '../../packages/client/src'

const test = makeTest({ scope: 'file', verbose: true })

// Cannot batch: assertions are interleaved between every action.
test('login button is disabled until both fields are filled', async ({ device }) => {
  const loginBtn      = device.getById('btn_login')
  const emailInput    = device.getById('input_email')
  const passwordInput = device.getById('input_password')

  await expect(loginBtn).toBeDisabled()

  await emailInput.type('user@nova.test')
  await expect(loginBtn).toBeDisabled()

  await passwordInput.type('password123')
  await expect(loginBtn).toBeEnabled()
}, 20_000)

// 2 types + 1 tap collapse from ~6 RPCs to 1.
test('shows "Invalid credentials" for a bad login', async ({ device }) => {
  const loginBtn  = device.getById('btn_login')
  const errorText = device.getByText('Invalid credentials')

  await expect(loginBtn).toBeVisible()

  await device.batch()
    .typeInto(device.getById('input_email'),    'bad@user.com')
    .typeInto(device.getById('input_password'), 'wrongpassword')
    .tap(loginBtn)
    .run()

  await expect(errorText).toBeVisible({ timeout: 10_000 })
  await expect(loginBtn).toBeVisible()
}, 30_000)

// 2 types + tap + daemon-side spinner wait collapse from ~10 RPCs to 1.
test('navigates to dashboard on valid login', async ({ device }) => {
  const loginBtn  = device.getById('btn_login')
  const spinner   = device.getById('spinner_login')
  const dashboard = device.getByDescription('Dashboard screen')

  await expect(loginBtn).toBeVisible()

  await device.batch()
    .typeInto(device.getById('input_email'),    'user@nova.test')
    .typeInto(device.getById('input_password'), 'password123')
    .tap(loginBtn)
    .waitVisible(spinner,  3_000)
    .waitHidden(spinner,   5_000)
    .run()

  await expect(dashboard).toBeVisible({ timeout: 5_000 })
  await expect(loginBtn).toBeHidden()
}, 30_000)

test('auto-waits for tick counter increase', async ({ device }) => {
  const tickCounter = device.getById('label_counter')

  await expect(tickCounter).toBeVisible()
  await expect(tickCounter).toContainText('4')
}, 30_000)

// Navigate to gestures screen + wait for landmark in one shot.
// dragTo and longPress stay individual — each depends on the previous action's result.
test('performs action in gestures', async ({ device }) => {
  const dragBox        = device.getById('draggable_box')
  const dropBox        = device.getByText('Drop here')
  const holdMeButton   = device.getById('btn_long_press')
  const longPressLabel = device.getById('label_long_press_state')
  const droppedLabel   = device.getById('label_dropped')

  await device.batch()
    .tap(device.getByText('Gestures screen'))
    .waitVisible(dragBox, 5_000)
    .run()

  await dragBox.dragTo(dropBox)
  await expect(droppedLabel).toBeVisible()

  await holdMeButton.longPress()
  await expect(longPressLabel).toHaveText('Long pressed!', { timeout: 3_000 })

  await device.batch()
    .goBack()
    .waitVisible(device.getByDescription('Dashboard screen'))
    .run()
}, 30_000)

// Navigate to perms screen + trigger camera request + navigate back, two batches.
test('wait for permission and allow camera', async ({ device }) => {
  const cameraPermissionBtn = device.getByText('Request').nth(1)

  await device.batch()
    .tap(device.getByText('Perms'))
    .waitVisible(cameraPermissionBtn, 5_000)
    .run()

  await cameraPermissionBtn.tap()
  await expect(device.getByText('granted')).toBeVisible()

  await device.batch()
    .goBack()
    .waitVisible(device.getByDescription('Dashboard screen'))
    .run()
}, 30_000)

// Navigate to list screen + scroll to last item.
test('auto-scrolls in list screen', async ({ device }) => {
  const lastListItem      = device.getByText('Item 20')
  const contentOfLastItem = device.getByText('Content for item_19')

  await device.batch()
    .tap(device.getByText('List screen'))
    .waitVisible(device.getById('list_items'), 5_000)
    .run()

  await lastListItem.tap({ scrollIntoView: true })
  await expect(contentOfLastItem).toBeVisible()
}, 30_000)
