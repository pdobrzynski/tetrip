/**
 * Interruptions - incoming call and SMS (Android Emulator only)
 *
 * Run:  pnpm tetrip:run examples/individual/interruptions.individual.test.ts
 * Prereq: pnpm tetrip:connect, an emulator
 *
 * On a real device these tests are skipped: calls and SMS are simulated
 * through the emulator's console.
 */

import { makeTest, expect } from '../../packages/client/src/fixtures'
import { APP, openAt } from '../support/app'

const CALLER = '5551234'

// Each test starts on the Lifecycle screen, which shows the call state. One connection
// for the file; on a device without the emulator console the app is not even started.
const test = makeTest({
  scope: 'file',
  skipResetIf: async (device) => !device.isEmulator,
  reset: (device) => openAt(device, 'lifecycle', 'screen_lifecycle'),
})

test('an answered call reaches the app, which keeps its state', async ({ device, skip }) => {
  if (!device.isEmulator) skip('needs the Android Emulator')
  await device.getById('input_saved').type('draft')

  // Whether the in-call screen then covers the app depends on the phone app - the call state does not.
  await device.simulateIncomingCall(CALLER)
  await device.answerCall()
  await expect(device.getById('call_state')).toHaveText('Call: in call')

  await device.endCall(CALLER)
  await device.foreground(APP)
  await expect(device.getById('call_state')).toHaveText('Call: idle')
  await expect(device.getById('input_saved')).toContainText('draft')
}, 40_000)

test('the app keeps running while a call rings', async ({ device, skip }) => {
  if (!device.isEmulator) skip('needs the Android Emulator')

  // On recent Android versions a ringing call is a heads-up notification over the app.
  await device.simulateIncomingCall(CALLER)
  await expect(device.getById('screen_lifecycle')).toBeVisible()
  await expect(device.getById('call_state')).toHaveText('Call: idle')
  // No endCall(): tetrip hangs up after the test.
}, 30_000)

test('the app keeps running while an SMS arrives', async ({ device, skip }) => {
  if (!device.isEmulator) skip('needs the Android Emulator')

  await device.simulateSms(CALLER, 'Your code is 1234')
  await expect(device.getById('screen_lifecycle')).toBeVisible()
}, 30_000)
