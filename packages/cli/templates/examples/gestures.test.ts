// Gestures screen - longPress, dragTo, swipe.
// Targets the moblight reference test app (com.nova.testapp).

import { makeTest, expect } from '@moblight/client/fixtures'

const test = makeTest({ scope: 'file' })

async function login(device: any) {
  await device.getById('input_email').type('user@nova.test')
  await device.getById('input_password').type('password123')
  await device.getById('btn_login').tap()
  await device.getByContentDesc('Dashboard screen').waitFor({ state: 'visible', timeout: 10_000 })
}

async function goToGestures(device: any) {
  await device.getByContentDesc('Go to Gestures screen').tap()
  await device.getById('screen_gestures').waitFor({ state: 'visible', timeout: 5_000 })
}

test('login to reach the dashboard', async ({ device }) => {
  await login(device)
}, 20_000)

test('longPress activates the hold-me button', async ({ device }) => {
  await goToGestures(device)

  await expect(device.getById('label_long_press_state')).toHaveText('Hold me')
  await device.getById('btn_long_press').longPress()
  await expect(device.getById('label_long_press_state')).toHaveText('Long pressed!', { timeout: 3_000 })

  await device.goBack()
  await device.getByContentDesc('Dashboard screen').waitFor()
}, 20_000)

test('dragTo drops a box in the drop zone', async ({ device }) => {
  await goToGestures(device)

  const dragBox = device.getById('draggable_box')
  const dropZone = device.getById('drop_zone')

  await dragBox.waitFor({ state: 'visible', timeout: 5_000 })
  await dragBox.dragTo(dropZone)

  await expect(device.getById('label_drop_state')).toHaveText('Dropped!', { timeout: 3_000 })
}, 20_000)
