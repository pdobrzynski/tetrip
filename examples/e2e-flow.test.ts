/**
 * Login flow — MVP end-to-end test
 *
 * Run:  npx vitest run examples/e2e-flow.test.ts
 * Prereq: mob connect (daemon running, port 7777 forwarded)
 */

import { describe, it, beforeAll, afterAll, beforeEach } from 'vitest'
import { Device, expect } from '../packages/client/src'

describe('e2e flow', () => {
  let device: Device

  beforeAll(async () => {
    device = await Device.connect()
  }, 20_000)

  afterAll(async () => {
    await device.disconnect()
  })

  beforeEach(async () => {
    await device.hideKeyboard()
  })

  it('login button is disabled until both fields are filled', async () => {
    const loginBtn      = device.getById('btn_login')
    const emailInput    = device.getById('input_email')
    const passwordInput = device.getById('input_password')

    await expect(loginBtn).toBeDisabled()

    await emailInput.type('user@nova.test')
    await expect(loginBtn).toBeDisabled()

    await passwordInput.type('password123')
    await expect(loginBtn).toBeEnabled()
  }, 20_000)

  it('shows "Invalid credentials" for a bad login', async () => {
    const loginBtn      = device.getById('btn_login')
    const emailInput    = device.getById('input_email')
    const passwordInput = device.getById('input_password')
    const errorText     = device.getByText('Invalid credentials')

    await expect(loginBtn).toBeVisible()

    await emailInput.type('bad@user.com')
    await passwordInput.type('wrongpassword')
    await loginBtn.tap()

    await expect(errorText).toBeVisible({ timeout: 10_000 })
    await expect(loginBtn).toBeVisible()
  }, 30_000)

  it('navigates to dashboard on valid login', async () => {
    const loginBtn      = device.getById('btn_login')
    const emailInput    = device.getById('input_email')
    const passwordInput = device.getById('input_password')
    const spinner       = device.getById('spinner_login')
    const dashboard     = device.getByDescription('Dashboard screen')

    await expect(loginBtn).toBeVisible()

    await emailInput.type('user@nova.test')
    await passwordInput.type('password123')
    await loginBtn.tap()

    await expect(spinner).toBeVisible({ timeout: 3_000 })
    await expect(spinner).toBeHidden({ timeout: 5_000 })

    await expect(dashboard).toBeVisible({ timeout: 5_000 })
    await expect(loginBtn).toBeHidden()
  }, 30_000)

  it('auto-waits for tick counter increase', async () => {
    const tickCounter      = device.getById('label_counter')

    await expect(tickCounter).toBeVisible()
    await expect(tickCounter).toContainText('4')
  }, 30_000)

  it('performs action in gestures', async () => {
    const gestures        = device.getByText('Gestures screen')
    const dragBox         = device.getById('draggable_box')
    const dropBox         = device.getByText('Drop here')
    const holdMeButton    = device.getById('btn_long_press')
    const longPressLabel  = device.getById('label_long_press_state')
    const droppedLabel    = device.getById('label_dropped')

    await gestures.tap()
    await expect(dragBox).toBeVisible()

    await dragBox.dragTo(dropBox)
    await expect(droppedLabel).toBeVisible()

    await holdMeButton.longPress()
    await expect(longPressLabel).toHaveText('Long pressed!', { timeout: 3_000 })
    await device.goBack()
  }, 30_000)

  it.only('auto-scrolls in list screen', async () => {
    const list              = device.getByText('List screen')
    const lastListItem      = device.getByText('Item 20')
    const contentOfLastItem = device.getByText('Content for item_19')

    await list.tap()
    await device.waitForNavigation({ to: 'list_items' })

    await lastListItem.tap()
    await expect(contentOfLastItem).toBeVisible()
  }, 30_000)
})
