/**
 * Screen-level tests - Forms, Async, List (batch edition)
 * Uses device.batch() wherever semantically valid (no assertions mid-chain).
 *
 * Run:  pnpm tetrip:run examples/batch/e2e-screens.batch.test.ts
 * Prereq: pnpm tetrip:connect (daemon running, port 7777 forwarded)
 */

import { makeTest, expect } from '../../packages/client/src/fixtures'
import type { Device } from '../../packages/client/src/Device'
import { openLogin } from '../support/app'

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

// Each test starts on the dashboard of a freshly started, logged-in app.
const test = makeTest({
  scope: 'file',
  verbose: true,
  reset: async (device) => {
    await openLogin(device)
    await login(device)
  },
})

// ── Forms: field interactions ─────────────────────────────────────────────────

test('form result screen shows submitted name and age', async ({ device }) => {
  await device.batch().tap(device.getByText('Forms screen')).waitVisible(device.getById('screen_forms'), 5_000).run()

  // type + type + tap submit + wait for result screen - no assertions mid-chain
  await device
    .batch()
    .typeInto(device.getById('input_name'), 'Alice')
    .typeInto(device.getById('input_age'), '30')
    .tap(device.getById('btn_submit_form'))
    .waitVisible(device.getById('screen_form_result'))
    .run()

  await expect(device.getById('label_form_data')).toContainText('name=Alice')
  await expect(device.getById('label_form_data')).toContainText('age=30')
}, 30_000)

test('switch toggles on and off', async ({ device }) => {
  await device.batch().tap(device.getByText('Forms screen')).waitVisible(device.getById('screen_forms'), 5_000).run()

  // assertions interleaved between taps - cannot batch the taps
  await expect(device.getByContentDesc('Enable feature toggle, currently off')).toBeVisible()

  await device.getById('switch_enabled').tap()
  await expect(device.getByContentDesc('Enable feature toggle, currently on')).toBeVisible()

  await device.getById('switch_enabled').tap()
  await expect(device.getByContentDesc('Enable feature toggle, currently off')).toBeVisible()
}, 20_000)

// ── Async: loading states ─────────────────────────────────────────────────────

test('load data shows spinner then success result', async ({ device }) => {
  await device.batch().tap(device.getByText('Async screen')).waitVisible(device.getById('screen_async'), 5_000).run()

  // tap + wait for spinner + wait for spinner gone + wait for success - one shot
  await device
    .batch()
    .tap(device.getById('btn_load'))
    .waitVisible(device.getById('spinner_loading'), 3_000)
    .waitHidden(device.getById('spinner_loading'), 10_000)
    .waitVisible(device.getById('label_success'), 10_000)
    .run()

  await expect(device.getById('label_success_data')).toContainText('Loaded at')
}, 30_000)

test('force-error checkbox makes load produce an error state', async ({ device }) => {
  await device.batch().tap(device.getByText('Async screen')).waitVisible(device.getById('screen_async'), 5_000).run()

  await device.getById('checkbox_should_fail').tap()
  await expect(device.getByContentDesc('Force error checkbox, checked')).toBeVisible()

  // tap load + wait for error label in one shot
  await device.batch().tap(device.getById('btn_load')).waitVisible(device.getById('label_error_async'), 10_000).run()

  await expect(device.getById('label_error_message')).toContainText('Simulated network error')
  await expect(device.getById('btn_retry')).toBeVisible()
  await expect(device.getById('btn_load')).toBeHidden()
}, 30_000)

test('unchecking force-error and tapping retry reaches success state', async ({ device }) => {
  await device.batch().tap(device.getByText('Async screen')).waitVisible(device.getById('screen_async'), 5_000).run()

  // trigger error - no assertion between checkbox tap and load tap
  await device
    .batch()
    .tap(device.getById('checkbox_should_fail'))
    .tap(device.getById('btn_load'))
    .waitVisible(device.getById('btn_retry'), 10_000)
    .run()

  await device.getById('checkbox_should_fail').tap()
  await expect(device.getByContentDesc('Force error checkbox, unchecked')).toBeVisible()

  await device.batch().tap(device.getById('btn_retry')).waitVisible(device.getById('label_success'), 10_000).run()

  await expect(device.getById('label_success_data')).toContainText('Retry succeeded')
}, 30_000)

test('reset from success restores the load-data button', async ({ device }) => {
  await device.batch().tap(device.getByText('Async screen')).waitVisible(device.getById('screen_async'), 5_000).run()

  await device.batch().tap(device.getById('btn_load')).waitVisible(device.getById('label_success'), 10_000).run()

  await device.getById('btn_reset').tap()
  await expect(device.getById('btn_load')).toBeVisible()
  await expect(device.getById('container_success')).toBeHidden()
}, 30_000)

// ── List: swipe-to-delete and detail navigation ───────────────────────────────

test('swiping a row left deletes it from the list', async ({ device }) => {
  await device.batch().tap(device.getByText('List screen')).waitVisible(device.getById('list_items'), 5_000).run()

  await expect(device.getById('list_item_item_0')).toBeVisible()

  await device.getById('swipeable_item_0').swipe('left')
  await expect(device.getById('list_item_item_0')).toBeHidden({ timeout: 3_000 })
  await expect(device.getById('list_item_item_1')).toBeVisible()
}, 20_000)

test('tapping a list item opens its detail screen', async ({ device }) => {
  await device
    .batch()
    .waitVisible(device.getByText('List screen'))
    .tap(device.getByText('List screen'))
    .waitVisible(device.getById('list_items'), 5_000)
    .run()

  await device.getById('list_item_item_1').tap()
  await expect(device.getById('screen_detail')).toBeVisible()
  await expect(device.getByText('Content for item_1')).toBeVisible()
}, 20_000)
