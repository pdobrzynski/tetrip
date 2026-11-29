/**
 * API mocking in proxy mode - the app keeps its real HTTPS URLs
 *
 * Run:  pnpm tetrip:run examples/individual/proxy.individual.test.ts
 * Prereq: pnpm tetrip:connect; testapp's debug build installed (it bundles this
 * machine's CA - `tetrip ca` - when it is built).
 *
 * During each test the device's HTTP proxy points at tetrip. Requests to
 * `api.tetrip.test` are decrypted and answered by device.route(); any other host
 * reaches the real internet. Traces show every request with its host.
 */

import { makeTest, expect } from '../../packages/client/src/fixtures'
import type { Device } from '../../packages/client/src/Device'
import { openScreen } from '../support/app'

const APP = 'com.tetrip.testapp'
const API = 'api.tetrip.test'
const EMAIL = 'user@tetrip.test'
const PASSWORD = 'password123'

/**
 * Starts testapp on its login screen. testapp has no backend of its own, so it
 * is given a URL; a real app has its URL built in and needs no extra.
 */
const startAt = (baseUrl: string) => async (device: Device) => {
  await device.launchApp(APP, { restart: true, extras: { baseUrl } })
  await device.getById('input_email').waitFor({ timeout: 15_000 })
}

const test = makeTest({ api: { proxy: { hosts: [API] } }, reset: startAt(`https://${API}`) })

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

test('logs in over HTTPS to the real host name', async ({ device }) => {
  await device.route('POST /login', { json: { token: 't-123' } })

  await submitLogin(device)

  await expect(device.getByContentDesc('Dashboard screen')).toBeVisible()
  const res = await device.waitForResponse(`POST ${API}/login`)
  expect(res?.status).toBe(200)
  expect(res?.request).toMatchObject({ host: API, scheme: 'https' })
  expect(res?.request.json()).toEqual({ email: EMAIL, password: PASSWORD })
}, 30_000)

test('answers by request body: a wrong password gets a 401', async ({ device }) => {
  await device.route('POST /login', { json: { token: 't-123' } })
  await device.route(
    'POST /login',
    { status: 401, json: { error: 'invalid_credentials' } },
    { match: (req) => (req.json() as { password: string }).password !== PASSWORD }
  )

  await submitLogin(device, 'wrong')

  await expect(device.getById('label_error')).toHaveText('Invalid email or password')
}, 30_000)

test('a backend that does not answer in time shows a timeout', async ({ device }) => {
  await device.route(`POST ${API}/login`, { fail: 'hang' })
  await submitLogin(device)
  // testapp gives up after 5 s.
  await expect(device.getById('label_error')).toHaveText('Request timed out', { timeout: 10_000 })
}, 30_000)

// ── List ──────────────────────────────────────────────────────────────────────

test('pages through the list, one route per page', async ({ device }) => {
  await device.route('POST /login', { json: { token: 't-123' } })
  await device.route('GET /items?page=1', { json: itemsPage(1) })
  await device.route('GET /items?page=2', { json: itemsPage(2), delayMs: 800 })
  await submitLogin(device)
  await openScreen(device, 'Go to List screen', 'screen_list')

  await expect(device.getByText('Remote item 3')).toBeVisible()
  const first = await device.waitForRequest('GET /items')
  expect(first.headers.authorization).toBe('Bearer t-123')

  await device.getById('btn_load_more').tap()
  await expect(device.getByText('Remote item 6')).toBeVisible()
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

// ── Inspecting a real server ──────────────────────────────────────────────────

// Needs internet: httpbin.org echoes each request back. `inspect` decrypts its
// traffic and forwards it unchanged, so the trace shows both sides in full.
const inspect = makeTest({
  api: { proxy: { inspect: ['httpbin.org'] } },
  reset: startAt('https://httpbin.org/anything'),
})

inspect(
  'forwards an inspected host to the real server and records both sides',
  async ({ device }) => {
    await submitLogin(device)

    const res = await device.waitForResponse('POST httpbin.org/anything/login', { timeout: 15_000 })
    expect(res?.status).toBe(200)
    expect((res?.json() as { json: unknown }).json).toEqual({ email: EMAIL, password: PASSWORD })
  },
  30_000
)
