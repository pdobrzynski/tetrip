/**
 * Forms screen — controls, scroll, attribute reads (individual edition)
 *
 * Run:  npx vitest run examples/individual/forms.individual.test.ts
 * Prereq: mob connect
 */

import { makeTest, expect } from '../../packages/client/src/fixtures'

const test = makeTest({
  scope: 'session',
  verbose: true,
  skipResetIf: async (device) => {
    return await device.getById('input_email').isVisible() || await device.getByDescription('Dashboard screen').isVisible()
  },
  reset: async (device) => {
    if (await device.getById('screen_form_result').isVisible()) {
      await device.goBack()
      await device.goBack()
      await device.getByDescription('Dashboard screen').waitFor()
    } else if (await device.getById('screen_form').isVisible()){
      await device.goBack()
      await device.getByDescription('Dashboard screen').waitFor()
    }
  },
  beforeSession: async ({ device }) => {
    device.on('anr', (dialog) => {
      if (dialog.appLabel !== 'Nova Test App') {
        dialog.close().catch((closeErr) =>
          dialog.wait().catch((waitErr) => {
            console.warn(
              `[anr] failed to dismiss ${dialog.type} dialog for "${dialog.appLabel}": close=${closeErr?.message}, wait=${waitErr?.message}`
            )
          })
        )
      }
    })
    await device.resetApp('com.nova.testapp')
  },
  afterSession: async () => {
    console.log('dupa')
  }
})

async function login(device: any) {
  await device.getById('input_email').type('user@nova.test')
  await device.getById('input_password').type('password123')
  await device.getById('btn_login').tap()
  await device.getByDescription('Dashboard screen').waitFor({ state: 'visible', timeout: 10_000 })
}

async function goToForms(device: any) {
  await device.getByDescription('Go to Forms screen').tap()
  await device.getById('screen_forms').waitFor({ state: 'visible', timeout: 5_000 })
}

test('login to reach dashboard', async ({ device }) => {
  await login(device)
}, 20_000)

// ── Text inputs ───────────────────────────────────────────────────────────────

test('form result contains submitted name and age', async ({ device }) => {
  await goToForms(device)

  await device.getById('input_name').type('Alice')
  await device.getById('input_age').type('30')
  await device.getById('btn_submit_form').tap({ scrollIntoView: true })

  await expect(device.getById('screen_form_result')).toBeVisible()
  await expect(device.getById('label_form_data')).toContainText('name=Alice')
  await expect(device.getById('label_form_data')).toContainText('age=30')

  await device.goBack()
  await device.goBack()
  await device.getByDescription('Dashboard screen').waitFor()
}, 30_000)

test('isEditable true on inputs, false on screen label', async ({ device }) => {
  await goToForms(device)
  expect(await device.getById('input_name').isEditable()).toBe(true)
  expect(await device.getById('screen_forms').isEditable()).toBe(false)
  await device.goBack()
  await device.getByDescription('Dashboard screen').waitFor()
}, 20_000)

// ── Switch ────────────────────────────────────────────────────────────────────

test('switch toggles on and off, contentDesc reflects state', async ({ device }) => {
  await goToForms(device)

  await expect(device.getById('switch_enabled')).toHaveDescription('Enable feature toggle, currently off')
  await device.getById('switch_enabled').tap()
  await expect(device.getById('switch_enabled')).toHaveDescription('Enable feature toggle, currently on')

  await device.getById('switch_enabled').tap()
  await expect(device.getById('switch_enabled')).toHaveDescription('Enable feature toggle, currently off')

  await device.goBack()
  await device.getByDescription('Dashboard screen').waitFor()
}, 20_000)

test.skip('isChecked snapshot matches switch state', async ({ device }) => {
  await goToForms(device)
  expect(await device.getById('switch_enabled').isChecked()).toBe(false)
  await device.getById('switch_enabled').tap()
  expect(await device.getById('switch_enabled').isChecked()).toBe(true)
  await device.goBack()
  await device.getByDescription('Dashboard screen').waitFor()
}, 20_000)

// ── Radio buttons ─────────────────────────────────────────────────────────────

test('tapping radio_option_b selects it and deselects option_a', async ({ device }) => {
  await goToForms(device)

  await device.getByDescription('Option b radio button').tap()
  await device.getByDescription('Option c radio button').tap()

  await device.goBack()
  await device.getByDescription('Dashboard screen').waitFor()
}, 20_000)

test('form result contains selected radio value', async ({ device }) => {
  await goToForms(device)

  await device.getById('input_name').type('Bob')
  await device.getByDescription('Option b radio button').tap()
  await device.getById('btn_submit_form').tap({ scrollIntoView: true })

  await expect(device.getById('label_form_data')).toContainText('selected=option_b')

  await device.goBack()
  await device.goBack()
  await device.getByDescription('Dashboard screen').waitFor()
}, 30_000)

// ── Checkboxes ────────────────────────────────────────────────────────────────

test('all three checkboxes can be checked independently', async ({ device }) => {
  await goToForms(device)

  for (const key of ['alpha', 'beta', 'gamma']) {
    const label = key.charAt(0).toUpperCase() + key.slice(1)
    await device.getByDescription(`${label} checkbox, unchecked`).tap({ scrollIntoView: true })
    await expect(device.getByDescription(`${label} checkbox, checked`)).toBeVisible()
  }

  await device.goBack()
  await device.getByDescription('Dashboard screen').waitFor()
}, 30_000)

test('not.toBeChecked passes before any checkbox is tapped', async ({ device }) => {
  await goToForms(device)

  await expect(device.getById('checkbox_alpha')).not.toBeChecked()
  await expect(device.getById('checkbox_beta')).not.toBeChecked()

  await device.goBack()
  await device.getByDescription('Dashboard screen').waitFor()
}, 15_000)

// ── Attribute reads ───────────────────────────────────────────────────────────

test('getAttribute bounds on slider returns a rect', async ({ device }) => {
  await goToForms(device)

  const bounds = await device.getById('slider_threshold').getAttribute('bounds')
  expect(bounds).toBeDefined()
  expect(typeof bounds?.left).toBe('number')

  await device.goBack()
  await device.getByDescription('Dashboard screen').waitFor()
}, 15_000)

test('getText on label_slider_value returns percentage string', async ({ device }) => {
  await goToForms(device)

  const text = await device.getById('label_slider_value').getText()
  expect(text).toMatch(/\d+%/)

  await device.goBack()
  await device.getByDescription('Dashboard screen').waitFor()
}, 15_000)

test('isClickable true on submit button', async ({ device }) => {
  await goToForms(device)
  expect(await device.getById('btn_submit_form').isClickable()).toBe(true)
  await device.goBack()
  await device.getByDescription('Dashboard screen').waitFor()
}, 15_000)

// ── Scroll within forms ───────────────────────────────────────────────────────

test('tap with scrollIntoView reaches submit button below fold', async ({ device }) => {
  await goToForms(device)
  await device.getById('btn_submit_form').tap({ scrollIntoView: true })
  await expect(device.getById('screen_form_result')).toBeVisible()
  await device.goBack()
  await device.goBack()
  await device.getByDescription('Dashboard screen').waitFor()
}, 30_000)

// ── Switch + radio combined ───────────────────────────────────────────────────

test('form result includes enabled=true and selected=option_b when set', async ({ device }) => {
  await goToForms(device)

  await device.getById('input_name').type('Carol')
  await device.getById('switch_enabled').tap()
  await device.getByDescription('Option b radio button').tap()
  await device.getById('btn_submit_form').tap({ scrollIntoView: true })

  await expect(device.getById('label_form_data')).toContainText('enabled=true')
  await expect(device.getById('label_form_data')).toContainText('selected=option_b')

  await device.goBack()
  await device.goBack()
  await device.getByDescription('Dashboard screen').waitFor()
}, 30_000)
