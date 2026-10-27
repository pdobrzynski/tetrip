import { makeTest } from '../../fixtures.js'

const test = makeTest({ scope: 'file' })

test('needs a file-scope device', async ({ device }) => {
  await device.pressBack()
})
