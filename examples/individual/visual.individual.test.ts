/**
 * Visual testing - expect(device).toHaveView() (individual edition)
 *
 * First run: set MOBLIGHT_UPDATE_SNAPSHOTS=1 to capture reference PNGs.
 * Subsequent runs: comparison mode - fails if pixels differ beyond threshold.
 *
 * Run:  MOBLIGHT_UPDATE_SNAPSHOTS=1 npx vitest run examples/individual/visual.individual.test.ts
 *       npx vitest run examples/individual/visual.individual.test.ts
 * Prereq: mob connect
 */

import { makeTest, expect } from '../../packages/client/src/fixtures'

const test = makeTest({
  reset: async (device) => {
    await device.launchActivity('com.nova.testapp/com.nova.testapp.MainActivity')
    await device.getById('input_email').waitFor({ state: 'visible', timeout: 10_000 })
  },
})

// ── Login screen ──────────────────────────────────────────────────────────────

test('login screen matches reference snapshot', async ({ device }) => {
  await expect(device).toHaveView('login-screen')
}, 20_000)

test('login screen with text typed matches separate snapshot', async ({ device }) => {
  await device.getById('input_email').type('user@nova.test')
  await device.hideKeyboard()
  await expect(device).toHaveView('login-screen-with-email')
}, 20_000)

test('login error state matches snapshot', async ({ device }) => {
  await device.getById('input_email').type('bad@user.com')
  await device.getById('input_password').type('wrong')
  await device.getById('btn_login').tap()
  await device.getById('label_error').waitFor({ state: 'visible', timeout: 5_000 })
  await device.hideKeyboard()
  await expect(device).toHaveView('login-screen-error')
}, 25_000)

// ── Dashboard screen ──────────────────────────────────────────────────────────

test('gestures screen matches reference snapshot', async ({ device }) => {
  await device.getById('input_email').type('user@nova.test')
  await device.getById('input_password').type('password123')
  await device.getById('btn_login').tap()
  await device.getByContentDesc('Dashboard screen').waitFor({ state: 'visible', timeout: 10_000 })
  await device.getByContentDesc('Go to Gestures screen').tap()
  await device.getById('screen_gestures').waitFor({ state: 'visible', timeout: 5_000 })
  await expect(device).toHaveView('gestures-screen')
}, 30_000)

// ── Stricter threshold ────────────────────────────────────────────────────────

test('login screen passes with strict threshold 0.02', async ({ device }) => {
  await expect(device).toHaveView('login-screen-strict', { threshold: 0.02 })
}, 20_000)

// ── Custom snapshotDir ────────────────────────────────────────────────────────

test.skip('login screen written to custom snapshot directory', async ({ device }) => {
  await expect(device).toHaveView('login-custom-dir', { snapshotDir: 'visual-snapshots/custom' })
}, 20_000)

// ── Mismatch detection (only run manually to verify diff output) ──────────────

test('mutated screen produces pixel diff error', async ({ device }) => {
  // Type something to visually alter the screen, then compare to clean reference.
  // Expected: throws with "X pixels differ" and writes diff PNG.
  await device.getById('input_email').type('mutation@test.com')
  await expect(device).toHaveView('login-screen')
}, 20_000)
