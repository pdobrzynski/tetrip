/**
 * API mocking - the app talks to tetrip's mock server instead of a backend
 *
 * Run:  pnpm tetrip:run examples/individual/api.individual.test.ts
 * Prereq: pnpm tetrip:connect
 *
 * `api: true` launches the app with the mock server's URL (the `baseUrl`
 * launch extra, which testapp's debug build reads). Each test declares the
 * responses it needs with device.route(); a request without a route fails the test.
 */

import { makeTest, expect } from '../../packages/client/src/fixtures'
import type { Device } from '../../packages/client/src/Device'
import { openLogin, openScreen } from '../support/app'

const EMAIL = 'user@tetrip.test'
const PASSWORD = 'password123'

// Each test starts on the login screen of a freshly started app, pointed at the mock server.
const test = makeTest({ api: true, reset: openLogin })

async function submitLogin(device: Device, password = PASSWORD): Promise<void> {
  await device.getById('input_email').type(EMAIL)
  await device.getById('input_password').type(password)
  await device.getById('btn_login').tap()
}

/** Items 1..total, `size` per page. */
function itemsPage(page: number, size = 3, total = 6) {
  const first = (page - 1) * size + 1
  const items = Array.from({ length: Math.max(0, Math.min(size, total - first + 1)) }, (_, i) => ({
    id: first + i,
    title: `Remote item ${first + i}`,
  }))
  return { items, hasMore: first + size <= total }
}

// ── Login ─────────────────────────────────────────────────────────────────────

test('logs in with the credentials the user typed', async ({ device }) => {
  await device.route('POST /login', { json: { token: 't-123' } })

  await submitLogin(device)

  await expect(device.getByContentDesc('Dashboard screen')).toBeVisible()
  const req = await device.waitForRequest('POST /login')
  expect(req.json()).toEqual({ email: EMAIL, password: PASSWORD })
}, 30_000)

test('a 401 shows the invalid-credentials message', async ({ device }) => {
  await device.route('POST /login', { status: 401, json: { error: 'invalid_credentials' } })
  await submitLogin(device, 'wrong')
  await expect(device.getById('label_error')).toHaveText('Invalid email or password')
}, 30_000)

test('a 500 shows a server error', async ({ device }) => {
  await device.route('POST /login', { status: 500 })
  await submitLogin(device)
  await expect(device.getById('label_error')).toHaveText('Server error, try again')
}, 30_000)

test('a backend that does not answer in time shows a timeout', async ({ device }) => {
  await device.route('POST /login', { fail: 'hang' })
  await submitLogin(device)
  // testapp gives up after 5 s.
  await expect(device.getById('label_error')).toHaveText('Request timed out', { timeout: 10_000 })
}, 30_000)

test('a response that is not JSON is reported as unexpected', async ({ device }) => {
  await device.route('POST /login', { body: '<html>Bad gateway</html>' })
  await submitLogin(device)
  await expect(device.getById('label_error')).toHaveText('Unexpected response')
}, 30_000)

// ── List ──────────────────────────────────────────────────────────────────────

test('the list sends the session token and pages through items', async ({ device }) => {
  await device.route('POST /login', { json: { token: 't-123' } })
  await device.route('GET /items', (req) => ({ json: itemsPage(Number(req.query.page)) }))
  await submitLogin(device)
  await openScreen(device, 'Go to List screen', 'screen_list')

  await expect(device.getByText('Remote item 3')).toBeVisible()
  const first = await device.waitForRequest('GET /items')
  expect(first.headers.authorization).toBe('Bearer t-123')
  expect(first.query.page).toBe('1')

  await device.getById('btn_load_more').tap()
  await expect(device.getByText('Remote item 6')).toBeVisible()
  expect((await device.waitForRequest('GET /items')).query.page).toBe('2')
  await expect(device.getById('btn_load_more')).toBeHidden()
}, 40_000)

test('the app retries a 5xx on the list once', async ({ device }) => {
  await device.route('POST /login', { json: { token: 't-123' } })
  await device.route('GET /items', { json: itemsPage(1) })
  await device.route('GET /items', { status: 503 }, { times: 1 })
  await submitLogin(device)
  await openScreen(device, 'Go to List screen', 'screen_list')

  await expect(device.getByText('Remote item 1')).toBeVisible()
  expect(
    device
      .requests()
      .filter((r) => r.path === '/items')
      .map((r) => r.status)
  ).toEqual([503, 200])
}, 40_000)

test('a failed list load can be retried by the user', async ({ device }) => {
  await device.route('POST /login', { json: { token: 't-123' } })
  await device.route('GET /items', { json: itemsPage(1) })
  // Both the first call and the app's automatic retry fail.
  await device.route('GET /items', { status: 500 }, { times: 2 })
  await submitLogin(device)
  await openScreen(device, 'Go to List screen', 'screen_list')

  await expect(device.getById('list_error')).toHaveText('Server error, try again')
  await device.getById('btn_retry').tap()
  await expect(device.getByText('Remote item 1')).toBeVisible()
}, 40_000)
