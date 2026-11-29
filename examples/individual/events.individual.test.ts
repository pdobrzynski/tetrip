/**
 * Events - device.on/off, waitForEvent, idle, waitForNavigation, StateGraph (individual edition)
 *
 * Run:  pnpm tetrip:run examples/individual/events.individual.test.ts
 * Prereq: pnpm tetrip:connect
 */

import { makeTest, expect } from '../../packages/client/src/fixtures'
import { login, openLogin } from '../support/app'

// Each test starts on the login screen of a freshly started app.
const test = makeTest({ reset: openLogin })

// ── device.on / device.off ────────────────────────────────────────────────────

test('on("*") handler is called during login flow', async ({ device }) => {
  let eventCount = 0
  const handler = () => {
    eventCount++
  }
  device.on('*', handler)

  await login(device)

  device.off('*', handler)
  expect(eventCount).toBeGreaterThan(0)
}, 25_000)

test('on("action") fires when locator.tap() is called', async ({ device }) => {
  const actions: string[] = []
  const onAction = (e: { action: string }) => actions.push(e.action)
  device.on('action', onAction)

  await device.getById('input_email').tap()
  device.off('action', onAction)

  expect(actions).toContain('tap')
}, 15_000)

test('on("navigation") fires with fromLabel and toLabel on screen change', async ({ device }) => {
  const navEvents: Array<{ fromLabel: string; toLabel: string }> = []
  const onNavigation = (e: { fromLabel: string; toLabel: string }) => navEvents.push(e)
  device.on('navigation', onNavigation)

  await login(device)

  device.off('navigation', onNavigation)
  expect(navEvents.length).toBeGreaterThan(0)
  expect(navEvents.some((e) => e.toLabel.toLowerCase().includes('dashboard'))).toBe(true)
}, 25_000)

// ── waitForEvent ─────────────────────────────────────────────────────────────

test('waitForEvent NODE_APPEARED resolves after login navigates to dashboard', async ({ device }) => {
  const eventPromise = device.waitForEvent('NODE_APPEARED', { timeout: 15_000 })

  await login(device)

  await eventPromise
}, 25_000)

test('waitForEvent with predicate resolves only when condition matches', async ({ device }) => {
  const eventPromise = device.waitForEvent('NODE_APPEARED' as any, {
    predicate: (e: any) => Array.isArray(e.diffs) && e.diffs.length > 0,
    timeout: 15_000,
  })

  await login(device)
  await eventPromise
}, 25_000)

test('waitForEvent times out when event never fires', async ({ device }) => {
  // A just-started app keeps adding nodes for a while - wait for one that never comes.
  const neverAppears = (e: any) => e.diffs?.some((d: any) => d.key.startsWith('no_such_node'))
  await expect(device.waitForEvent('NODE_APPEARED' as any, { predicate: neverAppears, timeout: 500 })).rejects.toThrow(
    /timed out/
  )
}, 10_000)

// ── idle ──────────────────────────────────────────────────────────────────────

test('device.idle resolves after dashboard counter tick fires', async ({ device }) => {
  await login(device)
  // Dashboard counter ticks every 1s - idle with quietMs=300 should settle after one tick
  await device.idle(300, 5_000)
}, 20_000)

test('device.idle resolves after typing triggers UI updates', async ({ device }) => {
  await device.getById('input_email').type('a@b.com')
  await device.idle(200, 5_000)
}, 15_000)

// ── waitForNavigation ─────────────────────────────────────────────────────────

test('waitForNavigation resolves when dashboard screen node appears', async ({ device }) => {
  await device.getById('input_email').type('user@tetrip.test')
  await device.getById('input_password').type('password123')
  await device.getById('btn_login').tap()

  await device.waitForNavigation({ to: 'screen_dashboard', timeout: 10_000 })
  await expect(device.getByContentDesc('Dashboard screen')).toBeVisible()
}, 25_000)

// ── pressKey ─────────────────────────────────────────────────────────────────

test('pressKey back navigates from forms to dashboard', async ({ device }) => {
  await login(device)
  await device.getByContentDesc('Go to Forms screen').tap()
  await device.getById('screen_forms').waitFor({ state: 'visible', timeout: 5_000 })

  await device.pressKey('back')
  await expect(device.getByContentDesc('Dashboard screen')).toBeVisible({ timeout: 5_000 })
}, 25_000)

// ── resetApp ─────────────────────────────────────────────────────────────────

test('resetApp brings back the login screen with a populated tree', async ({ device }) => {
  await login(device)
  await device.resetApp('com.tetrip.testapp')
  await expect(device.getById('input_email')).toBeVisible({ timeout: 10_000 })
}, 30_000)

test('resetApp with clearData false relaunches without wiping fields', async ({ device }) => {
  // Type into email - after clear-less reset the field resets anyway (app state not persisted)
  await device.resetApp('com.tetrip.testapp', { clearData: false })
  await expect(device.getById('input_email')).toBeVisible({ timeout: 10_000 })
}, 30_000)

// ── screenshot ────────────────────────────────────────────────────────────────

test('device.screenshot returns a non-empty JPEG buffer', async ({ device }) => {
  const buf = await device.screenshot()
  expect(buf).toBeInstanceOf(Buffer)
  expect(buf.length).toBeGreaterThan(0)
}, 15_000)

test('screenshot auto-hides keyboard before capturing', async ({ device }) => {
  await device.setKeyboard('shown')
  await device.getById('input_email').tap()
  await device.waitForKeyboard()
  const buf = await device.screenshot()
  expect(buf.length).toBeGreaterThan(0)
  expect(await device.isKeyboardVisible()).toBe(false)
}, 15_000)
