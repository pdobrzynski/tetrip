/**
 * Login flow — end-to-end test (individual edition)
 * Uses only individual locator actions — no batch(). Each action is a separate RPC.
 *
 * Run:  npx vitest run examples/e2e-flow.individual.test.ts
 * Prereq: mob connect (daemon running, port 7777 forwarded)
 */

import { makeTest } from '../../packages/client/src/fixtures'
import { expect } from '../../packages/client/src'

const test = makeTest({ scope: 'file', verbose: true })

test('visual test for login screen', async ({ device }) => {
  await device.getById('input_email').type('bad@user.com')
  await expect(device).toHaveView('login-screen')
}, 30_000)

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

test('shows "Invalid credentials" for a bad login', async ({ device }) => {
  const loginBtn  = device.getById('btn_login')
  const errorText = device.getByText('Invalid credentials')

  await expect(loginBtn).toBeVisible()

  await device.getById('input_email').type('bad@user.com')
  await device.getById('input_password').type('wrongpassword')
  await loginBtn.tap()

  await expect(errorText).toBeVisible({ timeout: 10_000 })
  await expect(loginBtn).toBeVisible()
}, 30_000)

test('navigates to dashboard on valid login', async ({ device }) => {
  const loginBtn  = device.getById('btn_login')
  const spinner   = device.getById('spinner_login')
  const dashboard = device.getByDescription('Dashboard screen')

  await expect(loginBtn).toBeVisible()

  await device.getById('input_email').type('user@nova.test')
  await device.getById('input_password').type('password123')
  await loginBtn.tap()
  await spinner.waitFor({ state: 'visible', timeout: 3_000 })
  await spinner.waitFor({ state: 'hidden',  timeout: 5_000 })

  await expect(dashboard).toBeVisible({ timeout: 5_000 })
  await expect(loginBtn).toBeHidden()
}, 30_000)

test('auto-waits for tick counter increase', async ({ device }) => {
  const tickCounter = device.getById('label_counter')

  await expect(tickCounter).toBeVisible()
  await expect(tickCounter).toContainText('4')
}, 30_000)

test('performs action in gestures', async ({ device }) => {
  const dragBox        = device.getById('draggable_box')
  const dropBox        = device.getByText('Drop here')
  const holdMeButton   = device.getById('btn_long_press')
  const longPressLabel = device.getById('label_long_press_state')
  const droppedLabel   = device.getById('label_dropped')

  await device.getByText('Gestures screen').tap()
  await dragBox.waitFor({ state: 'visible', timeout: 5_000 })

  await dragBox.dragTo(dropBox)
  await expect(droppedLabel).toBeVisible()

  await holdMeButton.longPress()
  await expect(longPressLabel).toHaveText('Long pressed!', { timeout: 3_000 })

  await device.goBack()
  await device.getByDescription('Dashboard screen').waitFor()
}, 30_000)

test('wait for permission and allow camera', async ({ device }) => {
  const cameraPermissionBtn = device.getByText('Request').nth(1)

  await device.getByText('Perms').tap()
  await cameraPermissionBtn.waitFor({ state: 'visible', timeout: 5_000 })

  await cameraPermissionBtn.tap()
  await expect(device.getByText('granted')).toBeVisible()

  await device.goBack()
  await device.getByDescription('Dashboard screen').waitFor()
}, 30_000)

test('auto-scrolls in list screen', async ({ device }) => {
  const lastListItem      = device.getByText('Item 20')
  const contentOfLastItem = device.getByText('Content for item_19')

  await device.getByText('List screen').tap()
  await device.getById('list_items').waitFor({ state: 'visible', timeout: 5_000 })

  await lastListItem.tap({ scrollIntoView: true })
  await expect(contentOfLastItem).toBeVisible()
}, 30_000)
