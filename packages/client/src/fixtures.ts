import { test as base } from 'vitest'
import { Device } from './Device'
import { MoblightConfig } from './config'

type DeviceFixtures = {
  device: Device
}

/**
 * Drop-in replacement for Vitest's `test` that automatically connects a
 * `Device` before each test and disconnects it after.
 *
 * Import `test` (and optionally `expect`) from this module instead of
 * `vitest` to get device injection with no `beforeAll` / `afterAll` boilerplate.
 *
 * @example
 * // my-flow.test.ts
 * import { test, expect } from '../packages/client/src'
 *
 * test('login', async ({ device }) => {
 *   await device.getById('btn_login').tap()
 *   await expect(device.getByText('Home')).toBeVisible()
 * })
 *
 * // Per-test isolation (fresh device per test):
 * export const test = makeTest()
 *
 * // Shared device across the suite (faster — one connect/disconnect per file):
 * export const test = makeTest({ scope: 'file' })
 */
export function makeTest(options: {
  /** Device serial to connect to. Omit to use the first detected device. */
  serial?: string
  /** Vitest fixture scope. 'test' (default) = one device per test. 'file' = shared. */
  scope?: 'test' | 'file'
  /** Moblight or legacy timeout config passed to Device.connect(). */
  config?: MoblightConfig | { timeout?: number }
} = {}) {
  const { serial, scope = 'test', config = {} } = options

  return base.extend<DeviceFixtures>({
    device: [
      async ({}, use) => {
        const device = await Device.connect(serial, config)
        await use(device)
        await device.disconnect()
      },
      { scope },
    ],
  })
}

/** Pre-built test with default settings (per-test device, first available serial). */
export const test = makeTest()
