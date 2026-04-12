import { test as base } from 'vitest'
import { writeFileSync, mkdirSync } from 'fs'
import { join } from 'path'
import { Device } from './Device'
import { UIEvent } from './session/EventStream'
import { PermissionDialog } from './session/PermissionDialog'
import { ActionEvent } from './Locator'
import { MoblightConfig } from './config'

type UITraceEntry = {
  ms: number
  kind: 'ui'
  type: string
  source_id: string
  text: string
  diffs: Array<{ kind: string; key: string; text: string; visible: boolean }>
}

type PermissionTraceEntry = {
  ms: number
  kind: 'permission'
  permission: string
}

type ActionTraceEntry = { ms: number; kind: 'action' } & ActionEvent

type TraceEntry = UITraceEntry | PermissionTraceEntry | ActionTraceEntry

type DeviceFixtures = {
  device: Device
  /** Auto fixture — collects all UIEvents during the test and saves to traces/<name>.json. */
  _trace: void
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
  /**
   * Directory (relative to cwd) where per-test trace files are written.
   * Defaults to `'traces'`. Pass `false` to disable tracing.
   */
  traceDir?: string | false
} = {}) {
  const { serial, scope = 'test', config = {}, traceDir = 'traces' } = options

  return base.extend<DeviceFixtures>({
    device: [
      async ({}, use) => {
        const device = await Device.connect(serial, config)
        await use(device)
        await device.disconnect()
      },
      { scope },
    ],

    // Runs automatically for every test — no need to declare it as a parameter.
    _trace: [
      async ({ device, task }, use) => {
        if (!traceDir) { await use(); return }

        const entries: TraceEntry[] = []
        const t0 = Date.now()

        const uiListener = (event: UIEvent) => {
          entries.push({
            ms: Date.now() - t0,
            kind: 'ui',
            type: event.type,
            source_id: event.source_id ?? '',
            text: event.text ?? '',
            diffs: event.diffs?.map(d => ({
              kind: d.kind,
              key: d.key,
              text: d.node?.text ?? '',
              visible: d.node?.visible ?? false,
            })) ?? [],
          })
        }

        const permissionListener = (dialog: PermissionDialog) => {
          entries.push({
            ms: Date.now() - t0,
            kind: 'permission',
            permission: dialog.permission,
          })
        }

        const actionListener = (event: ActionEvent) => {
          entries.push({ ms: Date.now() - t0, kind: 'action', ...event })
        }

        device.on('*', uiListener)
        device.on('permission', permissionListener)
        device.on('action', actionListener)
        await use()
        device.off('*', uiListener)
        device.off('permission', permissionListener)
        device.off('action', actionListener)

        // Sanitise the test name for use as a filename.
        const safeName = task.name.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '').toLowerCase()
        mkdirSync(traceDir, { recursive: true })
        writeFileSync(join(traceDir, `${safeName}.json`), JSON.stringify(entries, null, 2))
      },
      { auto: true },
    ],
  })
}

/** Pre-built test with default settings (per-test device, first available serial). */
export const test = makeTest()
