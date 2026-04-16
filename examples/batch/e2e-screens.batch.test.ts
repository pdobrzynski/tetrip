/**
 * Screen-level tests — Forms, Async, List (batch edition)
 * Uses device.batch() wherever semantically valid (no assertions mid-chain).
 *
 * Run:  npx vitest run examples/e2e-screens.batch.test.ts
 * Prereq: mob connect (daemon running, port 7777 forwarded)
 */

import { makeTest } from '../../packages/client/src/fixtures'
import { expect } from '../../packages/client/src'

const test = makeTest({ scope: 'file', verbose: true })

// ── Setup: land on dashboard ──────────────────────────────────────────────────

test('login to reach dashboard', async ({ device }) => {
  await device.batch()
    .typeInto(device.getById('input_email'),    'user@nova.test')
    .typeInto(device.getById('input_password'), 'password123')
    .tap(device.getById('btn_login'))
    .waitVisible(device.getByDescription('Dashboard screen'), 10_000)
    .run()
}, 20_000)

// ── Forms: field interactions ─────────────────────────────────────────────────

test('form result screen shows submitted name and age', async ({ device }) => {
  await device.batch()
    .tap(device.getByText('Forms screen'))
    .waitVisible(device.getById('screen_forms'), 5_000)
    .run()

  // type + type + tap submit + wait for result screen — no assertions mid-chain
  await device.batch()
    .typeInto(device.getById('input_name'), 'Alice')
    .typeInto(device.getById('input_age'),  '30')
    .tap(device.getById('btn_submit_form'))
    .waitVisible(device.getById('screen_form_result'))
    .run()

  await expect(device.getById('label_form_data')).toContainText('name=Alice')
  await expect(device.getById('label_form_data')).toContainText('age=30')

  // form_result → forms → dashboard in one shot
  await device.batch()
    .goBack()
    .goBack()
    .waitVisible(device.getByDescription('Dashboard screen'))
    .run()
}, 30_000)

test.skip('radio buttons are mutually exclusive', async ({ device }) => {
  await device.batch()
    .tap(device.getByText('Forms screen'))
    .waitVisible(device.getById('screen_forms'), 5_000)
    .run()

  // assertions interleaved between taps — cannot batch
  await expect(device.getByDescription('Option a radio button, selected')).toBeVisible()

  await device.getById('radio_option_b').tap()
  await expect(device.getByDescription('Option b radio button, selected')).toBeVisible()
  await expect(device.getByDescription('Option a radio button, not selected')).toBeVisible()

  await device.getById('radio_option_c').tap()
  await expect(device.getByDescription('Option c radio button, selected')).toBeVisible()
  await expect(device.getByDescription('Option b radio button, not selected')).toBeVisible()

  await device.batch()
    .goBack()
    .waitVisible(device.getByDescription('Dashboard screen'))
    .run()
}, 20_000)

test('switch toggles on and off', async ({ device }) => {
  await device.batch()
    .tap(device.getByText('Forms screen'))
    .waitVisible(device.getById('screen_forms'), 5_000)
    .run()

  // assertions interleaved between taps — cannot batch the taps
  await expect(device.getByDescription('Enable feature toggle, currently off')).toBeVisible()

  await device.getById('switch_enabled').tap()
  await expect(device.getByDescription('Enable feature toggle, currently on')).toBeVisible()

  await device.getById('switch_enabled').tap()
  await expect(device.getByDescription('Enable feature toggle, currently off')).toBeVisible()

  await device.batch()
    .goBack()
    .waitVisible(device.getByDescription('Dashboard screen'))
    .run()
}, 20_000)

test.skip('checkboxes are independent — all three can be checked at once', async ({ device }) => {
  await device.batch()
    .tap(device.getByText('Forms screen'))
    .waitVisible(device.getById('screen_forms'), 5_000)
    .run()

  for (const key of ['alpha', 'beta', 'gamma']) {
    const label = key.charAt(0).toUpperCase() + key.slice(1)
    await device.getById(`checkbox_${key}`).tap()
    await expect(device.getByDescription(`${label} checkbox, checked`)).toBeVisible()
  }

  for (const key of ['alpha', 'beta', 'gamma']) {
    const label = key.charAt(0).toUpperCase() + key.slice(1)
    await expect(device.getByDescription(`${label} checkbox, checked`)).toBeVisible()
  }

  await device.batch()
    .goBack()
    .waitVisible(device.getByDescription('Dashboard screen'))
    .run()
}, 20_000)

test.skip('submitted form result includes switch and radio values', async ({ device }) => {
  await device.batch()
    .tap(device.getByText('Forms screen'))
    .waitVisible(device.getById('screen_forms'), 5_000)
    .run()

  await device.getById('input_name').type('Bob')
  await device.getById('switch_enabled').tap()
  await expect(device.getByDescription('Enable feature toggle, currently on')).toBeVisible()

  await device.getById('radio_option_b').tap()
  await expect(device.getByDescription('Option b radio button, selected')).toBeVisible()

  await device.batch()
    .tap(device.getById('btn_submit_form'))
    .waitVisible(device.getById('screen_form_result'))
    .run()

  await expect(device.getById('label_form_data')).toContainText('enabled=true')
  await expect(device.getById('label_form_data')).toContainText('selected=option_b')

  await device.batch()
    .goBack()
    .goBack()
    .waitVisible(device.getByDescription('Dashboard screen'))
    .run()
}, 30_000)

// ── Async: loading states ─────────────────────────────────────────────────────

test('load data shows spinner then success result', async ({ device }) => {
  await device.batch()
    .tap(device.getByText('Async screen'))
    .waitVisible(device.getById('screen_async'), 5_000)
    .run()

  // tap + wait for spinner + wait for spinner gone + wait for success — one shot
  await device.batch()
    .tap(device.getById('btn_load'))
    .waitVisible(device.getById('spinner_loading'), 3_000)
    .waitHidden(device.getById('spinner_loading'),  10_000)
    .waitVisible(device.getById('label_success'),   10_000)
    .run()

  await expect(device.getById('label_success_data')).toContainText('Loaded at')

  await device.batch()
    .goBack()
    .waitVisible(device.getByDescription('Dashboard screen'))
    .run()
}, 30_000)

test('force-error checkbox makes load produce an error state', async ({ device }) => {
  await device.batch()
    .tap(device.getByText('Async screen'))
    .waitVisible(device.getById('screen_async'), 5_000)
    .run()

  await device.getById('checkbox_should_fail').tap()
  await expect(device.getByDescription('Force error checkbox, checked')).toBeVisible()

  // tap load + wait for error label in one shot
  await device.batch()
    .tap(device.getById('btn_load'))
    .waitVisible(device.getById('label_error_async'), 10_000)
    .run()

  await expect(device.getById('label_error_message')).toContainText('Simulated network error')
  await expect(device.getById('btn_retry')).toBeVisible()
  await expect(device.getById('btn_load')).toBeHidden()

  await device.batch()
    .goBack()
    .waitVisible(device.getByDescription('Dashboard screen'))
    .run()
}, 30_000)

test('unchecking force-error and tapping retry reaches success state', async ({ device }) => {
  await device.batch()
    .tap(device.getByText('Async screen'))
    .waitVisible(device.getById('screen_async'), 5_000)
    .run()

  // trigger error — no assertion between checkbox tap and load tap
  await device.batch()
    .tap(device.getById('checkbox_should_fail'))
    .tap(device.getById('btn_load'))
    .waitVisible(device.getById('btn_retry'), 10_000)
    .run()

  await device.getById('checkbox_should_fail').tap()
  await expect(device.getByDescription('Force error checkbox, unchecked')).toBeVisible()

  await device.batch()
    .tap(device.getById('btn_retry'))
    .waitVisible(device.getById('label_success'), 10_000)
    .run()

  await expect(device.getById('label_success_data')).toContainText('Retry succeeded')

  await device.batch()
    .goBack()
    .waitVisible(device.getByDescription('Dashboard screen'))
    .run()
}, 30_000)

test('reset from success restores the load-data button', async ({ device }) => {
  await device.batch()
    .tap(device.getByText('Async screen'))
    .waitVisible(device.getById('screen_async'), 5_000)
    .run()

  await device.batch()
    .tap(device.getById('btn_load'))
    .waitVisible(device.getById('label_success'), 10_000)
    .run()

  await device.getById('btn_reset').tap()
  await expect(device.getById('btn_load')).toBeVisible()
  await expect(device.getById('container_success')).toBeHidden()

  await device.batch()
    .goBack()
    .waitVisible(device.getByDescription('Dashboard screen'))
    .run()
}, 30_000)

// ── List: swipe-to-delete and detail navigation ───────────────────────────────

test('swiping a row left deletes it from the list', async ({ device }) => {
  await device.batch()
    .tap(device.getByText('List screen'))
    .waitVisible(device.getById('list_items'), 5_000)
    .run()

  await expect(device.getById('list_item_item_0')).toBeVisible()

  await device.getById('swipeable_item_0').swipe('left')
  await expect(device.getById('list_item_item_0')).toBeHidden({ timeout: 3_000 })
  await expect(device.getById('list_item_item_1')).toBeVisible()

  await device.batch()
    .goBack()
    .waitVisible(device.getByDescription('Dashboard screen'))
    .run()
}, 20_000)

test('tapping a list item opens its detail screen', async ({ device }) => {
  await device.batch()
    .waitVisible(device.getByText('List screen'))
    .tap(device.getByText('List screen'))
    .waitVisible(device.getById('list_items'), 5_000)
    .run()

  await device.getById('list_item_item_1').tap()
  await expect(device.getById('screen_detail')).toBeVisible()
  await expect(device.getByText('Content for item_1')).toBeVisible()

  // detail → list → dashboard in one shot
  await device.batch()
    .goBack()
    .goBack()
    .waitVisible(device.getByDescription('Dashboard screen'))
    .run()
}, 20_000)
