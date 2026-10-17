/**
 * List screen - LazyColumn scroll, swipe-to-delete, detail navigation (individual edition)
 *
 * Run:  npx vitest run examples/individual/list.individual.test.ts
 * Prereq: mob connect
 */

import { makeTest, expect } from '../../packages/client/src/fixtures'

const test = makeTest({
  scope: 'session',
  verbose: true,
  // skipResetIf: async (device) => {
  //   return await device.getById('input_email').isVisible()
  // },
  // reset: async (device) => {
  //   if (await device.getById('screen_form_result').isVisible()) {
  //     await device.goBack()
  //     await device.goBack()
  //     await device.getByContentDesc('Dashboard screen').waitFor()
  //   } else if (await device.getById('screen_form').isVisible()){
  //     await device.goBack()
  //     await device.getByContentDesc('Dashboard screen').waitFor()
  //   }
  // },
  beforeSession: async ({ device }) => {
    device.on('anr', (dialog) => {
      if (dialog.appLabel !== 'Nova Test App') {
        dialog.wait().catch(() => dialog.close().catch(() => {}))
      }
    })
    await device.resetApp('com.nova.testapp')
  },
  afterSession: async () => {
    console.log('dupa')
  },
})

async function login(device: any) {
  await device.getById('input_email').type('user@nova.test')
  await device.getById('input_password').type('password123')
  await device.getById('btn_login').tap()
  await device.getByContentDesc('Dashboard screen').waitFor({ state: 'visible', timeout: 10_000 })
}

async function goToList(device: any) {
  await device.getByContentDesc('Go to List screen').tap()
  await device.getById('list_items').waitFor({ state: 'visible', timeout: 5_000 })
}

test.only('login to reach dashboard', async ({ device }) => {
  await login(device)
}, 20_000)

// ── Scroll ────────────────────────────────────────────────────────────────────

test('scroll down reveals items below the fold', async ({ device }) => {
  await goToList(device)

  await device.getById('list_items').scroll({ direction: 'down' })
  await device.waitForScrollIdle()
  await expect(device.getById('list_item_item_10')).toBeVisible({ timeout: 5_000 })

  await device.goBack()
  await device.getByContentDesc('Dashboard screen').waitFor()
}, 25_000)

test('scroll down then up returns to the top items', async ({ device }) => {
  await goToList(device)

  await device.getById('list_items').scroll({ direction: 'up', distance: 600 })
  await device.waitForScrollIdle()
  await device.getById('list_items').scroll({ direction: 'down', distance: 600 })
  await device.waitForScrollIdle()

  await expect(device.getById('list_item_item_0')).toBeVisible({ timeout: 5_000 })

  await device.goBack()
  await device.getByContentDesc('Dashboard screen').waitFor()
}, 30_000)

test('tap with scrollIntoView reaches item 19 at the bottom', async ({ device }) => {
  await goToList(device)

  await device.getById('list_item_item_19').tap({ scrollIntoView: true })
  await expect(device.getById('screen_detail')).toBeVisible({ timeout: 5_000 })
  await expect(device.getById('label_detail_content')).toContainText('item_19')

  await device.goBack()
  await device.goBack()
  await device.getByContentDesc('Dashboard screen').waitFor()
}, 30_000)

test('waitForScrollIdle resolves after a scroll action', async ({ device }) => {
  await goToList(device)

  await device.getById('list_items').scroll({ direction: 'down' })
  await device.waitForScrollIdle(3_000)

  await device.goBack()
  await device.getByContentDesc('Dashboard screen').waitFor()
}, 20_000)

// ── Swipe to delete ───────────────────────────────────────────────────────────

test.only('swipe left on first item deletes it', async ({ device }) => {
  await goToList(device)

  await expect(device.getById('list_item_item_0')).toBeVisible()
  await device.getById('swipeable_item_0').swipe('left')
  await expect(device.getById('list_item_item_0')).toBeHidden({ timeout: 5_000 })
  await expect(device.getById('list_item_item_1')).toBeVisible()

  await device.goBack()
  await device.getByContentDesc('Dashboard screen').waitFor()
}, 20_000)

test('swipe left count decreases after deletion', async ({ device }) => {
  await goToList(device)

  const before = await device.getByContentDesc('Swipeable row:').count()
  await device.getById('swipeable_item_0').swipe('left')
  await device.getById('list_item_item_0').waitFor({ state: 'hidden', timeout: 5_000 })
  const after = await device.getByContentDesc('Swipeable row:').count()
  expect(after).toBe(before - 1)

  await device.goBack()
  await device.getByContentDesc('Dashboard screen').waitFor()
}, 25_000)

// ── Detail navigation ─────────────────────────────────────────────────────────

test('tapping a list item opens its detail screen', async ({ device }) => {
  await goToList(device)

  await device.getById('list_item_item_1').tap()
  await expect(device.getById('screen_detail')).toBeVisible({ timeout: 5_000 })
  await expect(device.getById('label_detail_content')).toContainText('item_1')

  await device.goBack()
  await device.goBack()
  await device.getByContentDesc('Dashboard screen').waitFor()
}, 20_000)

test('goBack from detail returns to list screen', async ({ device }) => {
  await goToList(device)

  await device.getById('list_item_item_2').tap()
  await device.getById('screen_detail').waitFor({ state: 'visible', timeout: 5_000 })
  await device.goBack()
  await expect(device.getById('list_items')).toBeVisible({ timeout: 5_000 })

  await device.goBack()
  await device.getByContentDesc('Dashboard screen').waitFor()
}, 20_000)
