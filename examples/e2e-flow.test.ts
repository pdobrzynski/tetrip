/**
 * Login flow — end-to-end test
 *
 * Run:  npx vitest run examples/e2e-flow.test.ts
 * Prereq: mob connect (daemon running, port 7777 forwarded)
 */

import { writeFileSync } from 'fs'
import { beforeEach, afterEach } from 'vitest'
import { makeTest } from '../packages/client/src/fixtures'
import { expect } from '../packages/client/src'
import type { Device } from '../packages/client/src'
import type { UIEvent } from '../packages/client/src'

const test = makeTest({ scope: 'file' })

// Cannot batch: state is asserted between every action.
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

// Batched: 2 types + 1 tap collapse from ~6 RPCs to 1.
test('shows "Invalid credentials" for a bad login', async ({ device }) => {
  const loginBtn   = device.getById('btn_login')
  const errorText  = device.getByText('Invalid credentials')

  const events: Array<{
    ms: number
    type: string
    source_id: string
    text: string
    diffs: Array<{ kind: string; key: string; text: string; visible: boolean }>
  }> = []
  const t0 = Date.now()
  const listener = (event: UIEvent) => {
    events.push({
      ms: Date.now() - t0,
      type: event.type,
      source_id: event.source_id,
      text: event.text,
      diffs: event.diffs?.map(d => ({
        kind: d.kind,
        key: d.key,
        text: d.node?.text ?? '',
        visible: d.node?.visible ?? false,
      })) ?? [],
    })
  }
  device.on('*', listener)

  await expect(loginBtn).toBeVisible()

  await device.batch()
    .typeInto(device.getById('input_email'),    'bad@user.com')
    .typeInto(device.getById('input_password'), 'wrongpassword')
    .tap(loginBtn)
    .run()

  // Error text appearing is a real network-driven UI event — this is where
  // events actually flow through the gRPC stream.
  await expect(errorText).toBeVisible({ timeout: 10_000 })
  await expect(loginBtn).toBeVisible()

  await device.idle(500, 3000)
  device.off('*', listener)
  writeFileSync('examples/events.json', JSON.stringify(events, null, 2))
}, 30_000)

// Batched: 2 types + tap + daemon-side spinner wait collapse from ~10 RPCs to 1.
// The spinner isn't in the tree when the batch is built — nodeKeyOf falls back
// to the resourceId suffix, which the daemon matches with endsWith.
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

// Batched: navigate to gestures screen + wait for content in one shot.
// dragTo and longPress stay sequential — they depend on intermediate state.
test('performs action in gestures', async ({ device }) => {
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

// Trigger and allow camera permission request
test('wait for permission and allow camera', async ({ device }) => {
  const permsScreen         = device.getByText('Perms')
  const cameraPermissionBtn = device.getByText('Request').nth(0)

  await permsScreen.tap()

  const [cameraPermission] = await Promise.all([
    device.waitForPermission('camera'),
    cameraPermissionBtn.tap(),
  ])

  await cameraPermission.allow()
  await expect(device.getByText('granted')).toBeVisible()

  await device.batch()
    .goBack()
    .waitVisible(device.getByDescription('Dashboard screen'))
    .run()
}, 30_000)

// Batched: navigate to list screen + wait for navigation landmark in one shot.
test('auto-scrolls in list screen', async ({ device }) => {
  const lastListItem      = device.getByText('Item 20')
  const contentOfLastItem = device.getByText('Content for item_19')

  await device.batch()
    .tap(device.getByText('List screen'))
    .waitVisible(device.getById('list_items'), 5_000)
    .run()

  await lastListItem.tap({ timeout: 20_000 })
  await expect(contentOfLastItem).toBeVisible()
}, 30_000)
