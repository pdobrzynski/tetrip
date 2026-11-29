// Gestures screen - longPress, dragTo.
// Targets the tetrip reference test app (com.tetrip.testapp).

import { makeTest, expect } from '@tetrip/client/fixtures'
import type { Device } from '@tetrip/client'

const APP = 'com.tetrip.testapp'

// Every test starts from a cold start on the dashboard - its deep link opens
// it logged in - so no test depends on another one having run first.
const test = makeTest({
  reset: async (device) => {
    await device.stopApp(APP)
    await device.openDeepLink('tetrip://open/dashboard', APP)
    await device.getById('screen_dashboard').waitFor({ timeout: 15_000 })
  },
})

async function goToGestures(device: Device) {
  await device.getByContentDesc('Go to Gestures screen').tap()
  await device.getById('screen_gestures').waitFor()
}

test('longPress activates the hold-me button', async ({ device }) => {
  await goToGestures(device)

  await expect(device.getById('label_long_press_state')).toHaveText('Hold me')
  await device.getById('btn_long_press').longPress()
  await expect(device.getById('label_long_press_state')).toHaveText('Long pressed!', { timeout: 3_000 })
}, 30_000)

test('dragTo drops a box in the drop zone', async ({ device }) => {
  await goToGestures(device)

  await device.getById('draggable_box').dragTo(device.getById('drop_zone'))

  await expect(device.getById('label_dropped')).toBeVisible({ timeout: 5_000 })
}, 30_000)
