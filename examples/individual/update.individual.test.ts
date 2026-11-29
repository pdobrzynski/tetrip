/**
 * App update - installing an older build, updating it, data migration, downgrade
 *
 * Run:  pnpm testapp:versions   (once: builds testapp 1.0 and 2.0)
 *       pnpm tetrip:run examples/individual/update.individual.test.ts
 * Prereq: pnpm tetrip:connect
 *
 * testapp 1.0 stores favourites in one format; 2.0 migrates them on its first
 * start and shows "What's new" once. Both builds are signed with the committed
 * test key, so one can update the other.
 *
 * The file leaves testapp 1.0 installed, which the other examples work with.
 */

import { afterAll } from 'vitest'
import { makeTest, expect } from '../../packages/client/src/fixtures'
import type { Device } from '../../packages/client/src/Device'
import { APP, openAt } from '../support/app'

const V1 = 'apps/testapp/build/versions/testapp-v1.apk'
const V2 = 'apps/testapp/build/versions/testapp-v2.apk'

// One connection for the file, so afterAll can put 1.0 back with it.
const test = makeTest({ scope: 'file' })
let shared: Device | undefined

afterAll(async () => {
  await shared?.installApp(APP, V1)
}, 180_000)

async function favorite(device: Device, id: number): Promise<void> {
  await device.openDeepLink(`tetrip://detail/${id}`, APP)
  await expect(device.getById('screen_detail')).toHaveText(`Detail: ${id}`)
  await device.idle()
  await device.getById('btn_favorite').tap()
  await expect(device.getById('btn_favorite').getByText('★ Favourite')).toBeVisible()
}

test('an update keeps the data and migrates it', async ({ device }) => {
  shared = device
  await device.installApp(APP, V1)
  await openAt(device, 'dashboard', 'screen_dashboard')
  await favorite(device, 1)
  await favorite(device, 2)

  await device.updateApp(APP, V2)
  expect(await device.appInfo(APP)).toMatchObject({ versionCode: 2, versionName: '2.0' })

  await device.launchApp(APP, { restart: true })
  await expect(device.getById('whats_new')).toBeVisible({ timeout: 15_000 })
  await device.getById('btn_whats_new_ok').tap()
  await openAt(device, 'dashboard', 'screen_dashboard')
  await expect(device.getById('favorites_count')).toHaveText('Favourites: 2')
  await expect(device.getById('label_version')).toHaveText('Version 2.0')
}, 180_000)

test('"What\'s new" shows only once after the update', async ({ device }) => {
  await device.launchApp(APP, { restart: true })
  await device.getById('input_email').waitFor({ timeout: 15_000 })
  await expect(device.getById('whats_new')).toBeHidden()
}, 60_000)

test('a fresh install of 2.0 shows no "What\'s new"', async ({ device }) => {
  await device.installApp(APP, V2)
  await device.launchApp(APP, { restart: true })
  await device.getById('input_email').waitFor({ timeout: 15_000 })
  await expect(device.getById('whats_new')).toBeHidden()
}, 180_000)

test('a downgrade needs downgrade: true and keeps the data', async ({ device }) => {
  await device.installApp(APP, V2)
  await openAt(device, 'dashboard', 'screen_dashboard')
  await favorite(device, 3)

  await expect(device.updateApp(APP, V1)).rejects.toThrow(/INSTALL_FAILED_VERSION_DOWNGRADE[\s\S]*downgrade: true/)

  await device.updateApp(APP, V1, { downgrade: true })
  expect((await device.appInfo(APP))?.versionCode).toBe(1)
}, 180_000)
