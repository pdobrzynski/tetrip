/**
 * Gestures screen - longPress, dragTo, swipe (individual edition)
 *
 * Run:  pnpm tetrip:run examples/individual/gestures.individual.test.ts
 * Prereq: pnpm tetrip:connect
 */

import { makeTest, expect } from '../../packages/client/src/fixtures'
import type { Device } from '../../packages/client/src/Device'
import { openAt, openScreen } from '../support/app'

// Each test starts on the dashboard of a freshly started, logged-in app.
const test = makeTest({
  scope: 'file',
  verbose: true,
  reset: (device) => openAt(device, 'dashboard', 'screen_dashboard'),
})

const goToGestures = (device: Device) => openScreen(device, 'Go to Gestures screen', 'screen_gestures')

// ── Long press ────────────────────────────────────────────────────────────────

test('longPress activates the hold-me button', async ({ device }) => {
  await goToGestures(device)

  await expect(device.getById('label_long_press_state')).toHaveText('Hold me')
  await device.getById('btn_long_press').longPress()
  await expect(device.getById('label_long_press_state')).toHaveText('Long pressed!', { timeout: 3_000 })
  await expect(device.getByContentDesc('Long press button, activated')).toBeVisible()
}, 20_000)

// ── Drag to (Locator target) ──────────────────────────────────────────────────

test('dragTo(Locator) drops box in the drop zone', async ({ device }) => {
  await goToGestures(device)

  const dragBox = device.getById('draggable_box')
  const dropZone = device.getById('drop_zone')

  await dragBox.waitFor({ state: 'visible', timeout: 5_000 })
  await dragBox.dragTo(dropZone)
  await expect(device.getById('label_dropped')).toBeVisible({ timeout: 5_000 })
}, 25_000)

// ── Drag to (BoundsQuery target) ──────────────────────────────────────────────

test('dragTo(BoundsQuery) drops box using absolute coordinates', async ({ device }) => {
  await goToGestures(device)

  const dragBox = device.getById('draggable_box')
  await dragBox.waitFor({ state: 'visible', timeout: 5_000 })

  const dropBounds = await device.getById('drop_zone').getAttribute('bounds')
  if (!dropBounds) throw new Error('drop_zone bounds not found')

  await dragBox.dragTo({
    left: dropBounds.left,
    top: dropBounds.top,
    right: dropBounds.right,
    bottom: dropBounds.bottom,
  })
  await expect(device.getById('label_dropped')).toBeVisible({ timeout: 5_000 })
}, 25_000)

// ── Swipe on list items ───────────────────────────────────────────────────────

test('swipe left on list item reveals delete label', async ({ device }) => {
  await device.getByContentDesc('Go to List screen').tap()
  await device.getById('list_items').waitFor({ state: 'visible', timeout: 5_000 })

  await device.getById('swipeable_item_0').swipe('left')
  await expect(device.getByContentDesc('Delete Item 1')).toBeVisible({ timeout: 3_000 })
}, 20_000)

test('swipe left removes item from list', async ({ device }) => {
  await device.getByContentDesc('Go to List screen').tap()
  await device.getById('list_items').waitFor({ state: 'visible', timeout: 5_000 })

  await expect(device.getById('list_item_item_0')).toBeVisible()
  await device.getById('swipeable_item_0').swipe('left')
  await expect(device.getById('list_item_item_0')).toBeHidden({ timeout: 5_000 })
}, 20_000)

// ── longPress via pressKey ────────────────────────────────────────────────────

test('pressKey back navigates to previous screen', async ({ device }) => {
  await goToGestures(device)
  await device.pressKey('back')
  await expect(device.getByContentDesc('Dashboard screen')).toBeVisible({ timeout: 5_000 })
}, 15_000)
