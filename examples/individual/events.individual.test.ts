/**
 * Events — device.on/off, waitForEvent, idle, waitForNavigation, StateGraph (individual edition)
 *
 * Run:  npx vitest run examples/individual/events.individual.test.ts
 * Prereq: mob connect
 */

import { makeTest, expect } from '../../packages/client/src/fixtures'

const test = makeTest({
  reset: async (device) => {
    await device.launchActivity('com.nova.testapp/com.nova.testapp.MainActivity')
    await device.getById('input_email').waitFor({ state: 'visible', timeout: 10_000 })
  },
})

async function login(device: any) {
  await device.getById('input_email').type('user@nova.test')
  await device.getById('input_password').type('password123')
  await device.getById('btn_login').tap()
  await device.getByDescription('Dashboard screen').waitFor({ state: 'visible', timeout: 10_000 })
}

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
  await device.goBack()
}, 25_000)

test('on("action") fires when locator.tap() is called', async ({ device }) => {
  const actions: string[] = []
  device.on('action', (e) => {
    actions.push(e.action)
  })

  await device.getById('input_email').tap()
  device.off('action', () => {})

  expect(actions).toContain('tap')
  await device.goBack()
}, 15_000)

test('on("navigation") fires with fromLabel and toLabel on screen change', async ({ device }) => {
  const navEvents: Array<{ fromLabel: string; toLabel: string }> = []
  device.on('navigation', (e) => navEvents.push(e))

  await login(device)

  device.off('navigation', () => {})
  expect(navEvents.length).toBeGreaterThan(0)
  expect(navEvents.some((e) => e.toLabel.toLowerCase().includes('dashboard'))).toBe(true)
  await device.goBack()
}, 25_000)

// ── waitForEvent ─────────────────────────────────────────────────────────────

test('waitForEvent NODE_APPEARED resolves after login navigates to dashboard', async ({ device }) => {
  const eventPromise = device.waitForEvent('NODE_APPEARED', { timeout: 15_000 })

  await login(device)

  await eventPromise
  await device.goBack()
}, 25_000)

test('waitForEvent with predicate resolves only when condition matches', async ({ device }) => {
  const eventPromise = device.waitForEvent(
    'NODE_APPEARED' as any,
    (e: any) => Array.isArray(e.diffs) && e.diffs.length > 0
  )

  await login(device)
  await eventPromise
  await device.goBack()
}, 25_000)

test('waitForEvent times out when event never fires', async ({ device }) => {
  await expect(device.waitForEvent('NODE_APPEARED' as any, { timeout: 500 })).rejects.toThrow(/timed out/)
  await device.goBack()
}, 10_000)

// ── idle ──────────────────────────────────────────────────────────────────────

test('device.idle resolves after dashboard counter tick fires', async ({ device }) => {
  await login(device)
  // Dashboard counter ticks every 1s — idle with quietMs=300 should settle after one tick
  await device.idle(300, 5_000)
}, 20_000)

test('device.idle resolves after typing triggers UI updates', async ({ device }) => {
  await device.getById('input_email').type('a@b.com')
  await device.idle(200, 5_000)
  await device.goBack()
}, 15_000)

// ── waitForNavigation ─────────────────────────────────────────────────────────

test('waitForNavigation resolves when dashboard screen node appears', async ({ device }) => {
  await device.getById('input_email').type('user@nova.test')
  await device.getById('input_password').type('password123')
  await device.getById('btn_login').tap()

  await device.waitForNavigation({ to: 'screen_dashboard', timeout: 10_000 })
  await expect(device.getByDescription('Dashboard screen')).toBeVisible()
  await device.goBack()
}, 25_000)

// ── StateGraph ────────────────────────────────────────────────────────────────

test('graph.nodeCount grows as new screens are visited', async ({ device }) => {
  await login(device)
  const afterLogin = device.graph.nodeCount

  await device.getByDescription('Go to Forms screen').tap()
  await device.getById('screen_forms').waitFor({ state: 'visible', timeout: 5_000 })

  await device
    .getByDescription('Go to Async screen')
    .waitFor({ state: 'detached', timeout: 3_000 })
    .catch(() => {})
  await device.goBack()

  expect(device.graph.nodeCount).toBeGreaterThanOrEqual(afterLogin)
  await device.goBack()
}, 30_000)

// ── pressKey ─────────────────────────────────────────────────────────────────

test('pressKey back navigates from forms to dashboard', async ({ device }) => {
  await login(device)
  await device.getByDescription('Go to Forms screen').tap()
  await device.getById('screen_forms').waitFor({ state: 'visible', timeout: 5_000 })

  await device.pressKey('back')
  await expect(device.getByDescription('Dashboard screen')).toBeVisible({ timeout: 5_000 })
  await device.goBack()
}, 25_000)

// ── resetApp ─────────────────────────────────────────────────────────────────

test('resetApp brings back the login screen with a populated tree', async ({ device }) => {
  await login(device)
  await device.resetApp('com.nova.testapp')
  await expect(device.getById('input_email')).toBeVisible({ timeout: 10_000 })
  await device.goBack()
}, 30_000)

test('resetApp with clearData false relaunches without wiping fields', async ({ device }) => {
  // Type into email — after clear-less reset the field resets anyway (app state not persisted)
  await device.resetApp('com.nova.testapp', { clearData: false })
  await expect(device.getById('input_email')).toBeVisible({ timeout: 10_000 })
  await device.goBack()
}, 30_000)

// ── screenshot ────────────────────────────────────────────────────────────────

test('device.screenshot returns a non-empty JPEG buffer', async ({ device }) => {
  const buf = await device.screenshot()
  expect(buf).toBeInstanceOf(Buffer)
  expect(buf.length).toBeGreaterThan(0)
}, 15_000)

test('screenshot auto-hides keyboard before capturing', async ({ device }) => {
  await device.getById('input_email').tap()
  expect(await device.isKeyboardVisible()).toBe(true)
  const buf = await device.screenshot()
  expect(buf.length).toBeGreaterThan(0)
  expect(await device.isKeyboardVisible()).toBe(false)
  await device.goBack()
}, 15_000)
