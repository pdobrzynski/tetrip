/**
 * Screen-level tests — Forms, Async, List (individual edition)
 * Uses only individual locator actions — no batch(). Each action is a separate RPC.
 *
 * Run:  npx vitest run examples/e2e-screens.individual.test.ts
 * Prereq: mob connect (daemon running, port 7777 forwarded)
 */

import { makeTest } from '../../packages/client/src/fixtures'
import { expect } from '../../packages/client/src'

const test = makeTest({ scope: 'file', verbose: true })

// ── Setup: land on dashboard ──────────────────────────────────────────────────

test('login to reach dashboard', async ({ device }) => {
  await device.getById('input_email').type('user@nova.test')
  await device.getById('input_password').type('password123')
  await device.getById('btn_login').tap()
  await device.getByDescription('Dashboard screen').waitFor({ state: 'visible', timeout: 10_000 })
}, 20_000)

// ── Forms: field interactions ─────────────────────────────────────────────────

test('form result screen shows submitted name and age', async ({ device }) => {
  await device.getByText('Forms screen').tap()
  await device.getById('screen_forms').waitFor({ state: 'visible', timeout: 5_000 })

  await device.getById('input_name').type('Alice')
  await device.getById('input_age').type('30')
  await device.getById('btn_submit_form').tap()

  await expect(device.getById('screen_form_result')).toBeVisible()
  await expect(device.getById('label_form_data')).toContainText('name=Alice')
  await expect(device.getById('label_form_data')).toContainText('age=30')

  await device.goBack()
  await device.goBack()
  await expect(device.getByDescription('Dashboard screen')).toBeVisible()
}, 30_000)

test.skip('radio buttons are mutually exclusive', async ({ device }) => {
  await device.getByText('Forms screen').tap()
  await device.getById('screen_forms').waitFor({ state: 'visible', timeout: 5_000 })

  await expect(device.getByDescription('Option a radio button, selected')).toBeVisible()

  await device.getById('radio_option_b').tap()
  await expect(device.getByDescription('Option b radio button, selected')).toBeVisible()
  await expect(device.getByDescription('Option a radio button, not selected')).toBeVisible()

  await device.getById('radio_option_c').tap()
  await expect(device.getByDescription('Option c radio button, selected')).toBeVisible()
  await expect(device.getByDescription('Option b radio button, not selected')).toBeVisible()

  await device.goBack()
  await expect(device.getByDescription('Dashboard screen')).toBeVisible()
}, 20_000)

test('switch toggles on and off', async ({ device }) => {
  await device.getByText('Forms screen').tap()
  await device.getById('screen_forms').waitFor({ state: 'visible', timeout: 5_000 })

  await expect(device.getByDescription('Enable feature toggle, currently off')).toBeVisible()

  await device.getById('switch_enabled').tap()
  await expect(device.getByDescription('Enable feature toggle, currently on')).toBeVisible()

  await device.getById('switch_enabled').tap()
  await expect(device.getByDescription('Enable feature toggle, currently off')).toBeVisible()

  await device.goBack()
  await expect(device.getByDescription('Dashboard screen')).toBeVisible()
}, 20_000)

test.skip('checkboxes are independent — all three can be checked at once', async ({ device }) => {
  await device.getByText('Forms screen').tap()
  await device.getById('screen_forms').waitFor({ state: 'visible', timeout: 5_000 })

  for (const key of ['alpha', 'beta', 'gamma']) {
    const label = key.charAt(0).toUpperCase() + key.slice(1)
    await device.getById(`checkbox_${key}`).tap()
    await expect(device.getByDescription(`${label} checkbox, checked`)).toBeVisible()
  }

  for (const key of ['alpha', 'beta', 'gamma']) {
    const label = key.charAt(0).toUpperCase() + key.slice(1)
    await expect(device.getByDescription(`${label} checkbox, checked`)).toBeVisible()
  }

  await device.goBack()
  await expect(device.getByDescription('Dashboard screen')).toBeVisible()
}, 20_000)

test.skip('submitted form result includes switch and radio values', async ({ device }) => {
  await device.getByText('Forms screen').tap()
  await device.getById('screen_forms').waitFor({ state: 'visible', timeout: 5_000 })

  await device.getById('input_name').type('Bob')
  await device.getById('switch_enabled').tap()
  await expect(device.getByDescription('Enable feature toggle, currently on')).toBeVisible()

  await device.getById('radio_option_b').tap()
  await expect(device.getByDescription('Option b radio button, selected')).toBeVisible()

  await device.getById('btn_submit_form').tap()

  await expect(device.getById('screen_form_result')).toBeVisible()
  await expect(device.getById('label_form_data')).toContainText('enabled=true')
  await expect(device.getById('label_form_data')).toContainText('selected=option_b')

  await device.goBack()
  await device.goBack()
  await expect(device.getByDescription('Dashboard screen')).toBeVisible()
}, 30_000)

// ── Async: loading states ─────────────────────────────────────────────────────

test('load data shows spinner then success result', async ({ device }) => {
  await device.getByText('Async screen').tap()
  await device.getById('screen_async').waitFor({ state: 'visible', timeout: 5_000 })

  await device.getById('btn_load').tap()
  await expect(device.getById('spinner_loading')).toBeVisible({ timeout: 3_000 })
  await expect(device.getById('label_success')).toBeVisible({ timeout: 10_000 })
  await expect(device.getById('spinner_loading')).toBeHidden()
  await expect(device.getById('label_success_data')).toContainText('Loaded at')

  await device.goBack()
  await expect(device.getByDescription('Dashboard screen')).toBeVisible()
}, 30_000)

test('force-error checkbox makes load produce an error state', async ({ device }) => {
  await device.getByText('Async screen').tap()
  await device.getById('screen_async').waitFor({ state: 'visible', timeout: 5_000 })

  await device.getById('checkbox_should_fail').tap()
  await expect(device.getByDescription('Force error checkbox, checked')).toBeVisible()

  await device.getById('btn_load').tap()
  await expect(device.getById('label_error_async')).toBeVisible({ timeout: 10_000 })
  await expect(device.getById('label_error_message')).toContainText('Simulated network error')
  await expect(device.getById('btn_retry')).toBeVisible()
  await expect(device.getById('btn_load')).toBeHidden()

  await device.goBack()
  await expect(device.getByDescription('Dashboard screen')).toBeVisible()
}, 30_000)

test('unchecking force-error and tapping retry reaches success state', async ({ device }) => {
  await device.getByText('Async screen').tap()
  await device.getById('screen_async').waitFor({ state: 'visible', timeout: 5_000 })

  await device.getById('checkbox_should_fail').tap()
  await device.getById('btn_load').tap()
  await expect(device.getById('btn_retry')).toBeVisible({ timeout: 10_000 })

  await device.getById('checkbox_should_fail').tap()
  await expect(device.getByDescription('Force error checkbox, unchecked')).toBeVisible()

  await device.getById('btn_retry').tap()
  await expect(device.getById('label_success')).toBeVisible({ timeout: 10_000 })
  await expect(device.getById('label_success_data')).toContainText('Retry succeeded')

  await device.goBack()
  await expect(device.getByDescription('Dashboard screen')).toBeVisible()
}, 30_000)

test('reset from success restores the load-data button', async ({ device }) => {
  await device.getByText('Async screen').tap()
  await device.getById('screen_async').waitFor({ state: 'visible', timeout: 5_000 })

  await device.getById('btn_load').tap()
  await expect(device.getById('label_success')).toBeVisible({ timeout: 10_000 })

  await device.getById('btn_reset').tap()
  await expect(device.getById('btn_load')).toBeVisible()
  await expect(device.getById('container_success')).toBeHidden()

  await device.goBack()
  await expect(device.getByDescription('Dashboard screen')).toBeVisible()
}, 30_000)

// ── List: swipe-to-delete and detail navigation ───────────────────────────────

test('swiping a row left deletes it from the list', async ({ device }) => {
  await device.getByText('List screen').tap()
  await device.getById('list_items').waitFor({ state: 'visible', timeout: 5_000 })

  await expect(device.getById('list_item_item_0')).toBeVisible()

  await device.getById('swipeable_item_0').swipe('left')
  await expect(device.getById('list_item_item_0')).toBeHidden({ timeout: 3_000 })
  await expect(device.getById('list_item_item_1')).toBeVisible()

  await device.goBack()
  await expect(device.getByDescription('Dashboard screen')).toBeVisible()
}, 20_000)

test('tapping a list item opens its detail screen', async ({ device }) => {
  await device.getByText('List screen').waitFor({ state: 'visible' })
  await device.getByText('List screen').tap()
  await device.getById('list_items').waitFor({ state: 'visible', timeout: 5_000 })

  await device.getById('list_item_item_1').tap()
  await expect(device.getById('screen_detail')).toBeVisible()
  await expect(device.getByText('Content for item_1')).toBeVisible()

  await device.goBack()
  await device.goBack()
  await expect(device.getByDescription('Dashboard screen')).toBeVisible()
}, 20_000)
