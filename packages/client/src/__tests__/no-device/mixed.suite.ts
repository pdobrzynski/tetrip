import { makeTest, expect } from '../../fixtures.js'

const test = makeTest({ traceMode: 'on' })

test('api only', async ({ request }) => {
  expect(await request.get(`${process.env.NO_DEVICE_API_URL}/items`)).toBeOK()
})

test('needs a device', async ({ device }) => {
  await device.pressBack()
})
