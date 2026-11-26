/**
 * Async screen - waiter, spinner, state machine, auto-wait (individual edition)
 *
 * Run:  pnpm tetrip:run examples/individual/async.individual.test.ts
 * Prereq: pnpm tetrip:connect
 */

import { makeTest, expect } from '../../packages/client/src/fixtures'
import { openAt } from '../support/app'

// Each test starts on the Async screen of a freshly started, logged-in app.
const test = makeTest({
  scope: 'file',
  verbose: true,
  reset: (device) => openAt(device, 'async', 'screen_async'),
})

// ── Loading → success path ────────────────────────────────────────────────────

test('spinner appears then success state after load', async ({ device }) => {
  await device.getById('btn_load').tap()
  await expect(device.getById('spinner_loading')).toBeVisible({ timeout: 3_000 })
  await expect(device.getById('label_success')).toBeVisible({ timeout: 10_000 })
  await expect(device.getById('spinner_loading')).toBeHidden()
  await expect(device.getById('label_success_data')).toContainText('Loaded at')
}, 30_000)

test('btn_load is disabled while spinner is showing', async ({ device }) => {
  await device.getById('btn_load').tap()
  await expect(device.getById('spinner_loading')).toBeVisible({ timeout: 3_000 })
  await expect(device.getById('btn_load')).toBeHidden()

  await device.getById('label_success').waitFor({ state: 'visible', timeout: 10_000 })
}, 30_000)

test('locator.waitFor with explicit timeout covers a long delay', async ({ device }) => {
  await device.getById('btn_load').tap()
  await device.getById('label_success').waitFor({ state: 'visible', timeout: 10_000 })
}, 30_000)

test('device.waitFor with predicate resolves after success text appears', async ({ device }) => {
  await device.getById('btn_load').tap()
  await device.waitFor((tree) => tree.nodes.some((n) => n.text === 'Success'), 10_000)
  await expect(device.getById('label_success')).toBeVisible()
}, 30_000)

test('reset button from success state restores the load button', async ({ device }) => {
  await device.getById('btn_load').tap()
  await device.getById('label_success').waitFor({ state: 'visible', timeout: 10_000 })

  await device.getById('btn_reset').tap()
  await expect(device.getById('btn_load')).toBeVisible()
  await expect(device.getById('container_success')).toBeHidden()
}, 30_000)

// ── Force-error path ──────────────────────────────────────────────────────────

test('force-error checkbox checked produces error state', async ({ device }) => {
  await device.getById('checkbox_should_fail').tap()
  await expect(device.getByContentDesc('Force error checkbox, checked')).toBeVisible()

  await device.getById('btn_load').tap()
  await expect(device.getById('label_error_async')).toBeVisible({ timeout: 10_000 })
  await expect(device.getById('label_error_message')).toContainText('Simulated network error')
  await expect(device.getById('btn_retry')).toBeVisible()
  await expect(device.getById('btn_load')).toBeHidden()
}, 30_000)

test('unchecking force-error and tapping retry reaches success', async ({ device }) => {
  await device.getById('checkbox_should_fail').tap()
  await device.getById('btn_load').tap()
  await device.getById('btn_retry').waitFor({ state: 'visible', timeout: 10_000 })

  await device.getById('checkbox_should_fail').tap()
  await expect(device.getByContentDesc('Force error checkbox, unchecked')).toBeVisible()

  await device.getById('btn_retry').tap()
  await expect(device.getById('label_success')).toBeVisible({ timeout: 10_000 })
  await expect(device.getById('label_success_data')).toContainText('Retry succeeded')
}, 45_000)

test('isChecked snapshot on checkbox_should_fail matches tapped state', async ({ device }) => {
  await expect(device.getById('checkbox_should_fail')).not.toBeChecked()
  await device.getById('checkbox_should_fail').tap()
  await expect(device.getById('checkbox_should_fail')).toBeChecked()
}, 20_000)

// ── not assertions ────────────────────────────────────────────────────────────

test('spinner is not visible before load starts', async ({ device }) => {
  await expect(device.getById('spinner_loading')).not.toBeVisible()
}, 15_000)
