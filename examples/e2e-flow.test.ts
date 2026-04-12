/**
 * Login flow — end-to-end test
 *
 * Run:  npx vitest run examples/e2e-flow.test.ts
 * Prereq: mob connect (daemon running, port 7777 forwarded)
 */

import { describe, it, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import { Device, expect } from '../packages/client/src'

describe('e2e flow', () => {
  let device: Device

  beforeAll(async () => {
    device = await Device.connect()
  }, 20_000)

  afterAll(async () => {
    await device?.disconnect()
  })

  beforeEach(async () => {
    await device.hideKeyboard()
  })

  afterEach(async () => {
    await device.hideKeyboard()
  })

  // Cannot batch: state is asserted between every action.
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

  // Batched: 2 types + 1 tap collapse from ~6 RPCs to 1.
  it('shows "Invalid credentials" for a bad login', async () => {
    const loginBtn   = device.getById('btn_login')
    const errorText  = device.getByText('Invalid credentials')

    await expect(loginBtn).toBeVisible()

    await device.batch()
      .typeInto(device.getById('input_email'),    'bad@user.com')
      .typeInto(device.getById('input_password'), 'wrongpassword')
      .tap(loginBtn)
      .run()

    await expect(errorText).toBeVisible({ timeout: 10_000 })
    await expect(loginBtn).toBeVisible()
  }, 30_000)

  // Batched: 2 types + tap + daemon-side spinner wait collapse from ~10 RPCs to 1.
  // The spinner isn't in the tree when the batch is built — nodeKeyOf falls back
  // to the resourceId suffix, which the daemon matches with endsWith.
  it('navigates to dashboard on valid login', async () => {
    const loginBtn  = device.getById('btn_login')
    const spinner   = device.getById('spinner_login')
    const dashboard = device.getByDescription('Dashboard screen')

    await expect(loginBtn).toBeVisible()

    await device.batch()
      .typeInto(device.getById('input_email'),    'user@nova.test')
      .typeInto(device.getById('input_password'), 'password123')
      .tap(loginBtn)
      .waitVisible(spinner,  3_000)   // daemon polls until spinner appears
      .waitHidden(spinner,   5_000)   // daemon polls until spinner disappears
      .run()

    await expect(dashboard).toBeVisible({ timeout: 5_000 })
    await expect(loginBtn).toBeHidden()
  }, 30_000)

  it('auto-waits for tick counter increase', async () => {
    const tickCounter = device.getById('label_counter')

    await expect(tickCounter).toBeVisible()
    await expect(tickCounter).toContainText('4')
  }, 30_000)

  // Batched: navigate to gestures screen + wait for content in one shot.
  // dragTo and longPress stay sequential — they depend on intermediate state.
  it('performs action in gestures', async () => {
    const dragBox        = device.getById('draggable_box')
    const dropBox        = device.getByText('Drop here')
    const holdMeButton   = device.getById('btn_long_press')
    const longPressLabel = device.getById('label_long_press_state')
    const droppedLabel   = device.getById('label_dropped')

    // Navigate and wait for the gestures screen in one round-trip.
    // draggable_box is not in the current tree — falls back to resourceId suffix match.
    await device.batch()
      .tap(device.getByText('Gestures screen'))
      .waitVisible(dragBox, 5_000)
      .run()

    await dragBox.dragTo(dropBox)
    await expect(droppedLabel).toBeVisible()

    await holdMeButton.longPress()
    await expect(longPressLabel).toHaveText('Long pressed!', { timeout: 3_000 })
    await device.goBack()
    await device.getByDescription('Dashboard screen').waitFor()
  }, 30_000)

  // Batched: navigate to list screen + wait for navigation landmark in one shot.
  it('auto-scrolls in list screen', async () => {
    const lastListItem      = device.getByText('Item 20')
    const contentOfLastItem = device.getByText('Content for item_19')

    await device.batch()
      .tap(device.getByText('List screen'))
      .waitVisible(device.getById('list_items'), 5_000)
      .run()

    await lastListItem.tap()
    await expect(contentOfLastItem).toBeVisible()
  }, 30_000)
})
