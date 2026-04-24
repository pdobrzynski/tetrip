/**
 * Async screen — waiter, spinner, state machine, auto-wait (individual edition)
 *
 * Run:  npx vitest run examples/individual/async.individual.test.ts
 * Prereq: mob connect
 */

import { makeTest } from '../../packages/client/src/fixtures'
import { expect } from '../../packages/client/src'
import { expect as expectValue } from "vitest"

const test = makeTest({ scope: 'file', verbose: true })

async function login(device: any) {
  await device.getById('input_email').type('user@nova.test')
  await device.getById('input_password').type('password123')
  await device.getById('btn_login').tap()
  await device.getByDescription('Dashboard screen').waitFor({ state: 'visible', timeout: 10_000 })
}

async function goToAsync(device: any) {
  await device.getByDescription('Go to Async screen').tap()
  await device.getById('screen_async').waitFor({ state: 'visible', timeout: 5_000 })
}

test('login to reach dashboard', async ({ device }) => {
  await login(device)
}, 20_000)

// ── Loading → success path ────────────────────────────────────────────────────

test('spinner appears then success state after load', async ({ device }) => {
  await goToAsync(device)

  await device.getById('btn_load').tap()
  await expect(device.getById('spinner_loading')).toBeVisible({ timeout: 3_000 })
  await expect(device.getById('label_success')).toBeVisible({ timeout: 10_000 })
  await expect(device.getById('spinner_loading')).toBeHidden()
  await expect(device.getById('label_success_data')).toContainText('Loaded at')

  await device.goBack()
  await device.getByDescription('Dashboard screen').waitFor()
}, 30_000)

test('btn_load is disabled while spinner is showing', async ({ device }) => {
  await goToAsync(device)

  await device.getById('btn_load').tap()
  await expect(device.getById('spinner_loading')).toBeVisible({ timeout: 3_000 })
  await expect(device.getById('btn_load')).toBeHidden()

  await device.getById('label_success').waitFor({ state: 'visible', timeout: 10_000 })
  await device.goBack()
  await device.getByDescription('Dashboard screen').waitFor()
}, 30_000)

test('locator.waitFor with explicit timeout covers a long delay', async ({ device }) => {
  await goToAsync(device)

  await device.getById('btn_load').tap()
  await device.getById('label_success').waitFor({ state: 'visible', timeout: 10_000 })

  await device.goBack()
  await device.getByDescription('Dashboard screen').waitFor()
}, 30_000)

test('device.waitFor with predicate resolves after success text appears', async ({ device }) => {
  await goToAsync(device)

  await device.getById('btn_load').tap()
  await device.waitFor(
    tree => tree.nodes.some(n => n.text === 'Success'),
    10_000
  )
  await expect(device.getById('label_success')).toBeVisible()

  await device.goBack()
  await device.getByDescription('Dashboard screen').waitFor()
}, 30_000)

test('reset button from success state restores the load button', async ({ device }) => {
  await goToAsync(device)

  await device.getById('btn_load').tap()
  await device.getById('label_success').waitFor({ state: 'visible', timeout: 10_000 })

  await device.getById('btn_reset').tap()
  await expect(device.getById('btn_load')).toBeVisible()
  await expect(device.getById('container_success')).toBeHidden()

  await device.goBack()
  await device.getByDescription('Dashboard screen').waitFor()
}, 30_000)

// ── Force-error path ──────────────────────────────────────────────────────────

test('force-error checkbox checked produces error state', async ({ device }) => {
  await goToAsync(device)

  await device.getById('checkbox_should_fail').tap()
  await expect(device.getByDescription('Force error checkbox, checked')).toBeVisible()

  await device.getById('btn_load').tap()
  await expect(device.getById('label_error_async')).toBeVisible({ timeout: 10_000 })
  await expect(device.getById('label_error_message')).toContainText('Simulated network error')
  await expect(device.getById('btn_retry')).toBeVisible()
  await expect(device.getById('btn_load')).toBeHidden()

  await device.goBack()
  await device.getByDescription('Dashboard screen').waitFor()
}, 30_000)

test('unchecking force-error and tapping retry reaches success', async ({ device }) => {
  await goToAsync(device)

  await device.getById('checkbox_should_fail').tap()
  await device.getById('btn_load').tap()
  await device.getById('btn_retry').waitFor({ state: 'visible', timeout: 10_000 })

  await device.getById('checkbox_should_fail').tap()
  await expect(device.getByDescription('Force error checkbox, unchecked')).toBeVisible()

  await device.getById('btn_retry').tap()
  await expect(device.getById('label_success')).toBeVisible({ timeout: 10_000 })
  await expect(device.getById('label_success_data')).toContainText('Retry succeeded')

  await device.goBack()
  await device.getByDescription('Dashboard screen').waitFor()
}, 45_000)

test('isChecked snapshot on checkbox_should_fail matches tapped state', async ({ device }) => {
  await goToAsync(device)

  expectValue(await device.getById('checkbox_should_fail').isChecked()).toBe(false)
  await device.getById('checkbox_should_fail').tap()
  expectValue(await device.getById('checkbox_should_fail').isChecked()).toBe(true)

  await device.goBack()
  await device.getByDescription('Dashboard screen').waitFor()
}, 20_000)

// ── not assertions ────────────────────────────────────────────────────────────

test('spinner is not visible before load starts', async ({ device }) => {
  await goToAsync(device)
  await expect(device.getById('spinner_loading')).not.toBeVisible()
  await device.goBack()
  await device.getByDescription('Dashboard screen').waitFor()
}, 15_000)
