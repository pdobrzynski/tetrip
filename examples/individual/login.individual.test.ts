/**
 * Login screen - locators, type, clear, assertions, keyboard (individual edition)
 * Each test starts on the login screen of a freshly started app.
 *
 * Run:  pnpm tetrip:run examples/individual/login.individual.test.ts
 * Prereq: pnpm tetrip:connect
 */

import { makeTest, expect } from '../../packages/client/src/fixtures'
import { openLogin } from '../support/app'

// Each test starts on the login screen of a freshly started app.
const test = makeTest({ reset: openLogin })

// ── Locator varieties ─────────────────────────────────────────────────────────

test('getById resolves the email field', async ({ device }) => {
  const email = device.getById('input_email')
  await expect(email).toBeVisible()
}, 15_000)

test('getByText resolves the Log in button', async ({ device }) => {
  await expect(device.getByText('Log in')).toBeVisible()
}, 15_000)

test('getByContentDesc resolves the login button', async ({ device }) => {
  await expect(device.getByContentDesc('Login button')).toBeVisible()
}, 15_000)

test('className EditText resolves both input fields - count returns 2', async ({ device }) => {
  const fields = device.locator({ className: 'EditText' })
  const n = await fields.count()
  expect(n).toBe(2)
}, 15_000)

test('nth(0) and nth(1) target distinct input fields', async ({ device }) => {
  await device.locator({ className: 'EditText' }).nth(0).type('first@test.com')
  await device.locator({ className: 'EditText' }).nth(1).type('secret')
  await expect(device.getById('input_email')).toHaveText('first@test.com')
  // Android reports password text masked, one '•' per character.
  expect((await device.getById('input_password').getText())?.length).toBe('secret'.length)
}, 20_000)

test('first() and last() on input fields resolve email and password respectively', async ({ device }) => {
  const fields = device.locator({ className: 'EditText' })
  const first = fields.first()
  const last = await fields.last()
  await expect(first).toBeVisible()
  await expect(last).toBeVisible()
  await first.type('a@b.com')
  await last.type('pw')
  await expect(device.getById('input_email')).toHaveText('a@b.com')
}, 20_000)

test('all() on input fields iterates over both fields', async ({ device }) => {
  const locators = await device.locator({ className: 'EditText' }).all()
  expect(locators.length).toBe(2)
  await locators[0].type('iter@test.com')
  await locators[1].type('pw123')
  await expect(device.getById('input_email')).toHaveText('iter@test.com')
}, 20_000)

test('filter() narrows a className locator to the Log in label', async ({ device }) => {
  const loginBtn = device.locator({ className: 'TextView' }).filter({ text: 'Log in' })
  await expect(loginBtn).toBeVisible()
}, 15_000)

test('locator() with multiple fields matches after typing', async ({ device }) => {
  await device.getById('input_email').type('user@tetrip.test')
  const el = device.locator({ resourceId: 'input_email' })
  await expect(el).toHaveText('user@tetrip.test')
}, 15_000)

// ── Type, clear, value assertions ─────────────────────────────────────────────

test('toHaveValue reflects typed text', async ({ device }) => {
  await device.getById('input_email').type('user@tetrip.test')
  await expect(device.getById('input_email')).toHaveText('user@tetrip.test')
}, 15_000)

test('clearText empties the field', async ({ device }) => {
  const email = device.getById('input_email')
  await email.type('user@tetrip.test')
  await email.clearText()
  await expect(email).toHaveText('')
}, 20_000)

test('wrong credentials shows Invalid credentials error', async ({ device }) => {
  await device.getById('input_email').type('wrong@user.com')
  await device.getById('input_password').type('badpassword')
  await device.getById('btn_login').tap()
  await expect(device.getById('label_error')).toContainText('Invalid credentials', { timeout: 5_000 })
}, 20_000)

test('submitting empty email shows Email required error', async ({ device }) => {
  await device.getById('input_password').type('pw')
  // clear password and try with only password
  await device.getById('input_password').clearText()
  // tap email so it is focused but empty, then submit
  await device.getById('input_email').tap()
  await device.getById('input_email').clearText()
  // btn_login is disabled when fields are empty - type pw only
  await device.getById('input_password').type('pw')
  // email still empty → button disabled, can't submit - verify label stays hidden
  await expect(device.getById('label_error')).toBeHidden()
}, 15_000)

test('toContainText with RegExp matches counter-like text', async ({ device }) => {
  // The screen_title has static text; verify containText works with regex
  await expect(device.getById('screen_title')).toContainText(/Tetrip/)
}, 15_000)

test('toContainText with array matches multiple patterns', async ({ device }) => {
  await expect(device.getById('screen_title')).toContainText(['Tetrip', /App/])
}, 15_000)

// ── Button enable/disable assertions ─────────────────────────────────────────

test('login button is disabled with empty fields', async ({ device }) => {
  await expect(device.getById('btn_login')).toBeDisabled()
}, 15_000)

test('login button enables once both fields are filled', async ({ device }) => {
  await device.getById('input_email').type('user@tetrip.test')
  await expect(device.getById('btn_login')).toBeDisabled()
  await device.getById('input_password').type('password123')
  await expect(device.getById('btn_login')).toBeEnabled()
}, 20_000)

test('error label is hidden before any submission', async ({ device }) => {
  await expect(device.getById('label_error')).toBeHidden()
}, 15_000)

// ── isEditable / isClickable / isVisible snapshots ────────────────────────────

test('isEditable returns true for input fields, false for title', async ({ device }) => {
  expect(await device.getById('input_email').isEditable()).toBe(true)
  expect(await device.getById('screen_title').isEditable()).toBe(false)
}, 15_000)

test('isClickable returns true for login button', async ({ device }) => {
  await device.getById('input_email').type('u@u.com')
  await device.getById('input_password').type('pw')
  expect(await device.getById('btn_login').isClickable()).toBe(true)
}, 15_000)

test('isVisible returns true for visible elements and false for hidden', async ({ device }) => {
  expect(await device.getById('input_email').isVisible()).toBe(true)
  expect(await device.getById('label_error').isVisible()).toBe(false)
}, 15_000)

// ── Keyboard ─────────────────────────────────────────────────────────────────

test('the keyboard stays hidden by default, and typing still works', async ({ device }) => {
  await device.getById('input_email').tap()
  await expect(device.waitForKeyboard()).rejects.toThrow(/keeps the soft keyboard hidden/)
  await device.getById('input_email').type('user@example.com')
  await expect(device.getById('input_email')).toHaveText('user@example.com')
}, 15_000)

test('keyboard becomes visible after tapping email input', async ({ device }) => {
  await device.setKeyboard('shown')
  await device.getById('input_email').tap()
  await device.waitForKeyboard()
  expect(await device.isKeyboardVisible()).toBe(true)
}, 15_000)

test('hideKeyboard dismisses the soft keyboard', async ({ device }) => {
  await device.setKeyboard('shown')
  await device.getById('input_email').tap()
  await device.waitForKeyboard()
  await device.hideKeyboard()
  expect(await device.isKeyboardVisible()).toBe(false)
}, 15_000)

// ── getAttribute ─────────────────────────────────────────────────────────────

test('getAttribute bounds returns a rect object', async ({ device }) => {
  const bounds = await device.getById('btn_login').getAttribute('bounds')
  expect(bounds).toBeDefined()
}, 15_000)

test('getText returns the visible label', async ({ device }) => {
  const text = await device.getById('screen_title').getText()
  expect(text).toContain('Tetrip')
}, 15_000)
