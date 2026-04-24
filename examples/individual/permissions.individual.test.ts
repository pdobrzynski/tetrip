/**
 * Permissions screen — waitForPermission, PermissionDialog methods (individual edition)
 *
 * Each test resets the app to avoid permanent grant state from a prior run.
 * Camera and location are tested with allowOnce() to keep the grant temporary.
 *
 * Run:  npx vitest run examples/individual/permissions.individual.test.ts
 * Prereq: mob connect
 */

import { makeTest, expect } from '../../packages/client/src/fixtures'

const test = makeTest({
  reset: async (device) => {
    await device.resetApp('com.nova.testapp')
    await device.getById('input_email').waitFor({ state: 'visible', timeout: 10_000 })
    // Login and navigate to permissions screen
    await device.getById('input_email').type('user@nova.test')
    await device.getById('input_password').type('password123')
    await device.getById('btn_login').tap()
    await device.getByDescription('Dashboard screen').waitFor({ state: 'visible', timeout: 10_000 })
    await device.getByDescription('Navigate to Perms').tap()
    await device.getById('screen_permissions').waitFor({ state: 'visible', timeout: 5_000 })
  },
})

// ── camera ────────────────────────────────────────────────────────────────────

test('waitForPermission camera resolves when dialog appears', async ({ device }) => {
  const [dialog] = await Promise.all([
    device.waitForPermission('camera', 10_000),
    device.getById('btn_request_camera').tap(),
  ])

  expect(dialog.permission).toBe('camera')
  await dialog.allowOnce()

  await expect(device.getById('label_camera_state')).toHaveText('granted', { timeout: 5_000 })
}, 30_000)

test('dialog.allow() grants camera permission', async ({ device }) => {
  const [dialog] = await Promise.all([
    device.waitForPermission('camera', 10_000),
    device.getById('btn_request_camera').tap(),
  ])

  await dialog.allow()
  await expect(device.getById('label_camera_state')).toHaveText('granted', { timeout: 5_000 })
}, 30_000)

test('dialog.deny() denies camera permission — label shows denied', async ({ device }) => {
  const [dialog] = await Promise.all([
    device.waitForPermission('camera', 10_000),
    device.getById('btn_request_camera').tap(),
  ])

  await dialog.deny()
  await expect(device.getById('label_camera_state')).toHaveText('denied', { timeout: 5_000 })
}, 30_000)

// ── location ──────────────────────────────────────────────────────────────────

test('allowWhileUsing grants location permission', async ({ device }) => {
  const [dialog] = await Promise.all([
    device.waitForPermission('location', 10_000),
    device.getById('btn_request_location').tap(),
  ])

  await dialog.allowWhileUsing()
  await expect(device.getById('label_location_state')).toHaveText('granted', { timeout: 5_000 })
}, 30_000)

// ── on('permission') auto-handler ────────────────────────────────────────────

test('device.on permission handler auto-denies camera dialog', async ({ device }) => {
  device.on('permission', dialog => dialog.deny())

  await device.getById('btn_request_camera').tap()
  await expect(device.getById('label_camera_state')).toHaveText('denied', { timeout: 10_000 })
}, 30_000)

// ── waitForPermission timeout ─────────────────────────────────────────────────

test('waitForPermission throws when no dialog appears within timeout', async ({ device }) => {
  await expect(
    device.waitForPermission('microphone', 1_000)
  ).rejects.toThrow(/waitForPermission/)
}, 15_000)
