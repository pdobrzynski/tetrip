/**
 * List screen - LazyColumn scroll, swipe-to-delete, detail navigation (individual edition)
 *
 * Run:  pnpm tetrip:run examples/individual/list.individual.test.ts
 * Prereq: pnpm tetrip:connect
 */

import { makeTest, expect } from '../../packages/client/src/fixtures'
import { openAt } from '../support/app'

// Each test starts on the List screen of a freshly started, logged-in app.
const test = makeTest({
  scope: 'session',
  verbose: true,
  reset: (device) => openAt(device, 'list', 'list_items'),
  beforeSession: async ({ device }) => {
    device.on('anr', (dialog) => {
      if (dialog.appLabel !== 'Tetrip Test App') {
        dialog.wait().catch(() => dialog.close().catch(() => {}))
      }
    })
  },
})

// ── Scroll ────────────────────────────────────────────────────────────────────

test('scrolling reveals items below the fold', async ({ device }) => {
  await expect(device.getById('list_item_item_14')).toBeHidden()

  // The direction is the finger's: moving it up brings later items into view.
  await device.getById('list_items').scroll({ direction: 'up', distance: 1200 })
  await device.waitForScrollIdle()
  await expect(device.getById('list_item_item_14')).toBeVisible({ timeout: 5_000 })
}, 25_000)

test('scroll down then up returns to the top items', async ({ device }) => {
  await device.getById('list_items').scroll({ direction: 'up', distance: 600 })
  await device.waitForScrollIdle()
  await device.getById('list_items').scroll({ direction: 'down', distance: 600 })
  await device.waitForScrollIdle()

  await expect(device.getById('list_item_item_0')).toBeVisible({ timeout: 5_000 })
}, 30_000)

test('tap with scrollIntoView reaches item 19 at the bottom', async ({ device }) => {
  await device.getById('list_item_item_19').tap({ scrollIntoView: true })
  await expect(device.getById('screen_detail')).toBeVisible({ timeout: 5_000 })
  await expect(device.getById('label_detail_content')).toContainText('item_19')
}, 30_000)

test('waitForScrollIdle resolves after a scroll action', async ({ device }) => {
  await device.getById('list_items').scroll({ direction: 'down' })
  await device.waitForScrollIdle(3_000)
}, 20_000)

// ── Swipe to delete ───────────────────────────────────────────────────────────

test('swipe left on first item deletes it', async ({ device }) => {
  await expect(device.getById('list_item_item_0')).toBeVisible()
  await device.getById('swipeable_item_0').swipe('left')
  await expect(device.getById('list_item_item_0')).toBeHidden({ timeout: 5_000 })
  await expect(device.getById('list_item_item_1')).toBeVisible()
}, 20_000)

test('swipe left removes only the swiped row', async ({ device }) => {
  const swiped = device.getByContentDesc('Swipeable row: Item 1')
  const next = device.getByContentDesc('Swipeable row: Item 2')
  // count() reads the screen once: wait for the rows to load first.
  await expect(swiped).toBeVisible()
  expect(await swiped.count()).toBe(1)
  expect(await next.count()).toBe(1)
  await device.getById('swipeable_item_0').swipe('left')
  await swiped.waitFor({ state: 'detached', timeout: 5_000 })
  expect(await next.count()).toBe(1)
}, 25_000)

// ── Detail navigation ─────────────────────────────────────────────────────────

test('tapping a list item opens its detail screen', async ({ device }) => {
  await device.getById('list_item_item_1').tap()
  await expect(device.getById('screen_detail')).toBeVisible({ timeout: 5_000 })
  await expect(device.getById('label_detail_content')).toContainText('item_1')
}, 20_000)

test('goBack from detail returns to list screen', async ({ device }) => {
  await device.getById('list_item_item_2').tap()
  await device.getById('screen_detail').waitFor({ state: 'visible', timeout: 5_000 })
  await device.goBack()
  await expect(device.getById('list_items')).toBeVisible({ timeout: 5_000 })
}, 20_000)
