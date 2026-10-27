import { makeTest } from '../../fixtures.js'

const test = makeTest({ devices: ['sender', 'receiver'] })

test('needs two devices', async ({ sender }) => {
  await sender.pressBack()
})
