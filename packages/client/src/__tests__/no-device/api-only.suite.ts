import { makeTest, expect } from '../../fixtures.js'

// File scope: the shared connection is only made when a test uses `device`.
const test = makeTest({ scope: 'file', traceMode: 'on' })

test('sends a request without a device', async ({ request }) => {
  const res = await request.get(`${process.env.NO_DEVICE_API_URL}/items`)
  expect(res).toBeOK()
})

test('uses no fixture', () => {})
