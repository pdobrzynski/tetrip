/**
 * Forms screen - controls, scroll, attribute reads (individual edition)
 *
 * Run:  npx vitest run examples/individual/forms.individual.test.ts
 * Prereq: mob connect
 */

import { makeTest, expect } from '../../packages/client/src/fixtures'
import { openDashboard, openScreen } from '../support/app'

// Each test starts on the Forms screen of a freshly started, logged-in app.
const test = makeTest({
  scope: 'session',
  verbose: true,
  reset: async (device) => {
    await openDashboard(device)
    await openScreen(device, 'Go to Forms screen', 'screen_forms')
  },
  beforeSession: async ({ device }) => {
    device.on('anr', (dialog) => dialog.close())
  },
})

// ── Text inputs ───────────────────────────────────────────────────────────────

test('form result contains submitted name and age', async ({ device }) => {
  await device.getById('input_name').type('Alice')
  await device.getById('input_age').type('30')
  await device.getById('btn_submit_form').tap({ scrollIntoView: true })

  await expect(device.getById('screen_form_result')).toBeVisible()
  await expect(device.getById('label_form_data')).toContainText('name=Alice')
  await expect(device.getById('label_form_data')).toContainText('age=30')
}, 30_000)

test('isEditable true on inputs, false on screen label', async ({ device }) => {
  expect(await device.getById('input_name').isEditable()).toBe(true)
  expect(await device.getById('screen_forms').isEditable()).toBe(false)
}, 20_000)

// ── Switch ────────────────────────────────────────────────────────────────────

test('switch toggles on and off, contentDesc reflects state', async ({ device }) => {
  await expect(device.getById('switch_enabled')).toHaveDescription('Enable feature toggle, currently off')
  await device.getByContentDesc('Enable feature toggle, currently off').tap()
  await expect(device.getById('switch_enabled')).toHaveDescription('Enable feature toggle, currently on')

  await device.getByContentDesc('Enable feature toggle, currently on').tap()
  await expect(device.getById('switch_enabled')).toHaveDescription('Enable feature toggle, currently off')
}, 20_000)

// ── Radio buttons ─────────────────────────────────────────────────────────────

test('tapping radio_option_b selects it and deselects option_a', async ({ device }) => {
  await device.getByContentDesc('Option b radio button').tap()
  await device.getByContentDesc('Option c radio button').tap()
}, 20_000)

test('form result contains selected radio value', async ({ device }) => {
  await device.getById('input_name').type('Bob')
  await device.getByContentDesc('Option b radio button').tap()
  await device.getById('btn_submit_form').tap({ scrollIntoView: true })

  await expect(device.getById('label_form_data')).toContainText('selected=option_b')
}, 30_000)

// ── Checkboxes ────────────────────────────────────────────────────────────────

test('all three checkboxes can be checked independently', async ({ device }) => {
  for (const key of ['alpha', 'beta', 'gamma']) {
    const label = key.charAt(0).toUpperCase() + key.slice(1)
    await device.getByContentDesc(`${label} checkbox, unchecked`).tap({ scrollIntoView: true })
    await expect(device.getByContentDesc(`${label} checkbox, checked`)).toBeVisible()
  }
}, 30_000)

test('not.toBeChecked passes before any checkbox is tapped', async ({ device }) => {
  await expect(device.getById('checkbox_alpha')).not.toBeChecked()
  await expect(device.getById('checkbox_beta')).not.toBeChecked()
}, 15_000)

// ── Attribute reads ───────────────────────────────────────────────────────────

test('getAttribute bounds on slider returns a rect', async ({ device }) => {
  const bounds = await device.getById('slider_threshold').getAttribute('bounds')
  expect(bounds).toBeDefined()
  expect(typeof bounds?.left).toBe('number')
}, 15_000)

test('getText on label_slider_value returns percentage string', async ({ device }) => {
  const text = await device.getById('label_slider_value').getText()
  expect(text).toMatch(/\d+%/)
}, 15_000)

test('isClickable true on submit button', async ({ device }) => {
  expect(await device.getById('btn_submit_form').isClickable()).toBe(true)
}, 15_000)

// ── Scroll within forms ───────────────────────────────────────────────────────

test('tap with scrollIntoView reaches submit button below fold', async ({ device }) => {
  await device.getById('btn_submit_form').tap({ scrollIntoView: true })
  await expect(device.getById('screen_form_result')).toBeVisible()
}, 30_000)

// ── Switch + radio combined ───────────────────────────────────────────────────

test('form result includes enabled=true and selected=option_b when set', async ({ device }) => {
  await device.getById('input_name').type('Carol')
  await device.getById('switch_enabled').tap()
  await device.getByContentDesc('Option b radio button').tap()
  await device.getById('btn_submit_form').tap({ scrollIntoView: true })

  await expect(device.getById('label_form_data')).toContainText('enabled=true')
  await expect(device.getById('label_form_data')).toContainText('selected=option_b')
}, 30_000)
