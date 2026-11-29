/**
 * Logging in through the API - the test logs in with a request and starts the
 * app with that session, so it skips the login screen
 *
 * Run:  pnpm tetrip:run examples/individual/api-login.individual.test.ts
 * Prereq: pnpm tetrip:connect
 *
 * The app has to accept the session: testapp's debug build reads the
 * `authToken` launch extra and keeps it where a login through the UI would
 * (see MainActivity). The backend is the in-memory one from
 * examples/support/backend.ts.
 */

import { afterAll, beforeAll, beforeEach } from 'vitest'
import { makeTest, expect } from '../../packages/client/src/fixtures'
import type { RequestClient } from '../../packages/client/src/api/RequestClient'
import { APP, openLoggedIn, openScreen } from '../support/app'
import { ItemsBackend } from '../support/backend'

const backend = new ItemsBackend()
beforeAll(() => backend.start())
afterAll(() => backend.stop())
beforeEach(() => backend.reset())

const test = makeTest({ api: true })

async function loginThroughApi(api: RequestClient): Promise<string> {
  const res = await api.post('/login', { json: { email: 'user@tetrip.test', password: 'password123' } })
  expect(res).toBeOK()
  return (res.json() as { token: string }).token
}

test('starts on the dashboard with a session from the API', async ({ device, request }) => {
  const token = await loginThroughApi(request.with({ baseUrl: backend.url }))

  await device.launchApp(APP, { restart: true, extras: { authToken: token } })

  await expect(device.getByContentDesc('Dashboard screen')).toBeVisible()
  await expect(device.getById('input_email')).toBeHidden()
}, 30_000)

test('the app sends that session with its own requests', async ({ device, request }) => {
  const api = request.with({ baseUrl: backend.url })
  expect(await api.post('/items', { json: { title: 'Saved before the app started' } })).toBeOK()
  const token = await loginThroughApi(api)

  // The app talks to the mock server; its list request is answered from the backend.
  await device.route('GET /items', async (req) => {
    const res = await api.get('/items', { query: req.query })
    return { status: res.status, json: res.json() }
  })
  await openLoggedIn(device, token)
  await openScreen(device, 'Go to List screen', 'screen_list')

  await expect(device.getByText('Saved before the app started')).toBeVisible()
  expect((await device.waitForRequest('GET /items')).headers.authorization).toBe(`Bearer ${token}`)
}, 40_000)
