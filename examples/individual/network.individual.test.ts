/**
 * Network conditions - offline, recovering, slow connections
 *
 * Run:  pnpm tetrip:run examples/individual/network.individual.test.ts
 * Prereq: pnpm tetrip:connect (over USB or a local emulator - going offline over adb Wi-Fi would cut the session)
 *
 * goOffline() turns Wi-Fi and mobile data off and makes the mock server refuse
 * requests; setNetworkProfile() slows mock responses down (and, on an emulator,
 * real traffic too). Everything is restored after each test.
 */

import { makeTest, expect } from '../../packages/client/src/fixtures'
import type { Device } from '../../packages/client/src/Device'
import { openLogin, openScreen } from '../support/app'

const test = makeTest({ api: true, reset: openLogin })

const ITEMS = { items: [{ id: 1, title: 'Remote item 1' }], hasMore: false }

async function logIn(device: Device): Promise<void> {
  await device.route('POST /login', { json: { token: 't-123' } })
  await device.getById('input_email').type('user@tetrip.test')
  await device.getById('input_password').type('password123')
  await device.getById('btn_login').tap()
  await device.getByContentDesc('Dashboard screen').waitFor({ timeout: 10_000 })
}

test('the offline banner follows the connection', async ({ device, skip }) => {
  if (!device.supports('network.offline')) skip('going offline would cut the session to this device')
  await device.goOffline()
  await expect(device.getById('network_banner')).toHaveText("You're offline")

  await device.goOnline()
  await expect(device.getById('network_banner')).toBeHidden()
}, 60_000)

test('a list opened offline shows the error and loads after retrying online', async ({ device, skip }) => {
  if (!device.supports('network.offline')) skip('going offline would cut the session to this device')
  await logIn(device)
  await device.route('GET /items', { json: ITEMS })

  await device.goOffline()
  // The banner shifts the screen down - wait for it before tapping.
  await expect(device.getById('network_banner')).toBeVisible()
  await openScreen(device, 'Go to List screen', 'screen_list')
  await expect(device.getById('list_error')).toHaveText('No connection')

  await device.goOnline()
  await device.getById('btn_retry').tap()
  await expect(device.getByText('Remote item 1')).toBeVisible()
}, 60_000)

test('on a slow network the list shows its loading indicator', async ({ device }) => {
  await logIn(device)
  await device.route('GET /items', { json: ITEMS })
  await device.setNetworkProfile({ latencyMs: 2_000 })

  await openScreen(device, 'Go to List screen', 'screen_list')
  await expect(device.getById('list_loading')).toBeVisible()
  await expect(device.getByText('Remote item 1')).toBeVisible({ timeout: 10_000 })
  await expect(device.getById('list_loading')).toBeHidden()
}, 60_000)
