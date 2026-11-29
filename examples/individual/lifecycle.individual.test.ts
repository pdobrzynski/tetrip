/**
 * Lifecycle screen - background, process death, rotation, device settings, deep links
 *
 * Run:  pnpm tetrip:run examples/individual/lifecycle.individual.test.ts
 * Prereq: pnpm tetrip:connect
 *
 * Settings changed here (rotation, dark mode, font scale, ...) are restored
 * automatically after each test.
 */

import { makeTest, expect } from '../../packages/client/src/fixtures'
import { APP, openAt } from '../support/app'

// Each test starts on the Lifecycle screen of a freshly started, logged-in app.
const test = makeTest({
  reset: (device) => openAt(device, 'lifecycle', 'screen_lifecycle'),
})

test('going to the background and back pauses and resumes the app', async ({ device }) => {
  await expect(device.getById('lifecycle_pauses')).toHaveText('Paused: 0')

  await device.background()
  await device.foreground(APP)

  await expect(device.getById('screen_lifecycle')).toBeVisible()
  await expect(device.getById('lifecycle_pauses')).toHaveText('Paused: 1')
  await expect(device.getById('lifecycle_restored')).toHaveText('Restored: no')
}, 30_000)

test('after process death the app restores the screen and saved input only', async ({ device }) => {
  await device.getById('input_saved').type('draft')
  await device.getById('input_unsaved').type('scratch')

  await device.simulateProcessDeath(APP)

  // A new process: counters start again, and the activity got its saved state back.
  await expect(device.getById('screen_lifecycle')).toBeVisible()
  await expect(device.getById('lifecycle_creates')).toHaveText('Created: 1')
  await expect(device.getById('lifecycle_restored')).toHaveText('Restored: yes')
  await expect(device.getById('input_saved')).toContainText('draft')
  await expect(device.getById('input_unsaved')).not.toContainText('scratch')
}, 40_000)

test('rotation recreates the activity and keeps saved input', async ({ device }) => {
  await device.getById('input_saved').type('draft')

  await device.rotate('landscape')

  await expect(device.getById('label_orientation')).toHaveText('Orientation: landscape')
  await expect(device.getById('lifecycle_restored')).toHaveText('Restored: yes')
  await expect(device.getById('input_saved')).toContainText('draft')
}, 30_000)

test('dark mode and font scale reach the app', async ({ device }) => {
  await device.setDarkMode(true)
  await expect(device.getById('label_theme')).toHaveText('Theme: dark')

  await device.setFontScale(1.3)
  await expect(device.getById('label_font_scale')).toHaveText('Font scale: 1.3')
}, 30_000)

test('locking and unlocking the screen pauses and resumes the app', async ({ device }) => {
  await device.lock()
  await device.unlock()

  await expect(device.getById('screen_lifecycle')).toBeVisible()
  // Some devices (seen on Samsung) pause the app twice between locking and unlocking.
  await expect(device.getById('lifecycle_pauses')).toContainText(/^Paused: [1-9]/)
}, 30_000)

test('a deep link opens the detail screen', async ({ device }) => {
  await device.openDeepLink('tetrip://detail/3', APP)
  await expect(device.getById('screen_detail')).toHaveText('Detail: 3')
}, 30_000)
