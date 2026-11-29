/**
 * API testing - the test sends requests to the backend itself (`request` fixture)
 *
 * Run:  pnpm tetrip:run examples/individual/api-request.individual.test.ts
 * Prereq: pnpm tetrip:connect
 *
 * The backend here is a small in-memory items API started by this file
 * (examples/support/backend.ts); in a real project `api.request.baseUrl` in
 * tetrip.config.ts points at your staging server. Requests the test sends
 * appear in the trace next to the app's.
 */

import { afterAll, beforeAll, beforeEach } from 'vitest'
import { makeTest, expect } from '../../packages/client/src/fixtures'
import type { Device } from '../../packages/client/src/Device'
import { openLogin, openScreen } from '../support/app'
import { ItemsBackend } from '../support/backend'

const backend = new ItemsBackend()
beforeAll(() => backend.start())
afterAll(() => backend.stop())
beforeEach(() => backend.reset())

const test = makeTest({ api: true, reset: openLogin })

async function submitLogin(device: Device): Promise<void> {
  await device.getById('input_email').type('user@tetrip.test')
  await device.getById('input_password').type('password123')
  await device.getById('btn_login').tap()
}

// ── The API on its own ────────────────────────────────────────────────────────

test('creates, reads and deletes an item', async ({ request }) => {
  const api = request.with({ baseUrl: backend.url })

  const created = await api.post('/items', { json: { title: 'Dune' } })
  expect(created).toHaveStatus(201)
  expect(created).toHaveHeader('location', /^\/items\/\d+$/)
  const { id } = created.json() as { id: number }

  expect(await api.get(`/items/${id}`)).toHaveJSON({ id, title: 'Dune' })

  expect(await api.delete(`/items/${id}`)).toHaveStatus(204)
  expect(await api.get(`/items/${id}`)).toHaveStatus(404)
}, 30_000)

test('rejects an item without a title', async ({ request }) => {
  const res = await request.with({ baseUrl: backend.url }).post('/items', { json: { title: ' ' } })

  expect(res).not.toBeOK()
  expect(res).toHaveStatus(400)
  expect(res).toHaveJSON({ error: 'title_required' })
}, 30_000)

test('pages through items', async ({ request }) => {
  const api = request.with({ baseUrl: backend.url })
  for (const title of ['A', 'B', 'C', 'D']) await api.post('/items', { json: { title } })

  expect(await api.get('/items', { query: { page: 1 } })).toHaveJSON({ hasMore: true })
  const last = await api.get('/items', { query: { page: 2 } })
  expect(last).toHaveJSON({ items: [{ title: 'D' }], hasMore: false })
}, 30_000)

// ── API and UI together ───────────────────────────────────────────────────────

test('an item created through the API shows in the app', async ({ device, request }) => {
  const api = request.with({ baseUrl: backend.url })
  expect(await api.post('/items', { json: { title: 'Created by the API' } })).toBeOK()

  // The app talks to the mock server; its list request is answered from the backend.
  await device.route('POST /login', { json: { token: 't-123' } })
  await device.route('GET /items', async (req) => {
    const res = await api.get('/items', { query: req.query })
    return { status: res.status, json: res.json() }
  })
  await submitLogin(device)
  await openScreen(device, 'Go to List screen', 'screen_list')

  await expect(device.getByText('Created by the API')).toBeVisible()
}, 40_000)
