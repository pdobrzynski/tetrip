/**
 * Visual testing - expect(device).toHaveView() (individual edition)
 *
 * First run: set TETRIP_UPDATE_SNAPSHOTS=1 to capture reference PNGs.
 * Subsequent runs: comparison mode - fails if pixels differ beyond threshold.
 *
 * Run:  TETRIP_UPDATE_SNAPSHOTS=1 pnpm tetrip:run examples/individual/visual.individual.test.ts
 *       pnpm tetrip:run examples/individual/visual.individual.test.ts
 * Prereq: pnpm tetrip:connect
 */

import { makeTest, expect } from '../../packages/client/src/fixtures'
import { openLogin } from '../support/app'

// Each test starts on the login screen of a freshly started app.
const test = makeTest({ reset: openLogin })

// ── Login screen ──────────────────────────────────────────────────────────────

test('login screen matches reference snapshot', async ({ device }) => {
  await expect(device).toHaveView('login-screen')
}, 20_000)

test('login screen with text typed matches separate snapshot', async ({ device }) => {
  await device.getById('input_email').type('user@tetrip.test')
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
  await device.getById('input_email').type('user@tetrip.test')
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

// ── Mismatch detection ────────────────────────────────────────────────────────

test('mutated screen produces pixel diff error', async ({ device, skip }) => {
  // Recording would overwrite the clean login-screen reference with the mutated screen.
  if (process.env.TETRIP_UPDATE_SNAPSHOTS) skip('compares against the recorded login-screen reference')
  // Typed text visually alters the screen, so the clean reference must not match.
  await device.getById('input_email').type('mutation@test.com')
  await expect(expect(device).toHaveView('login-screen')).rejects.toThrow(/pixels differ/)
}, 20_000)
