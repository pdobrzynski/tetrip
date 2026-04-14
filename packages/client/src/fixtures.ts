import { test as base } from 'vitest'
import { writeFileSync, mkdirSync } from 'fs'
import { join } from 'path'
import { Device, NavigationEvent } from './Device'
import { UIEvent } from './session/EventStream'
import { PermissionDialog } from './session/PermissionDialog'
import { ActionEvent } from './Locator'
import { MoblightConfig } from './config'
import { PoolClient } from './pool/PoolClient'

// ── Trace entry types ─────────────────────────────────────────────────────────

type DiffNode = {
  node_key:     string
  resource_id:  string
  class_name:   string
  text:         string
  content_desc: string
  bounds:       { left: number; top: number; right: number; bottom: number }
  clickable:    boolean
  focused:      boolean
  visible:      boolean
  enabled:      boolean
  checked:      boolean
  editable:     boolean
  scrollable:   boolean
  content_hash: number
}

/** Standard trace — lightweight summary of each event. */
type UITraceEntry = {
  ms:       number
  kind:     'ui'
  type:     string
  source_id: string
  text:     string
  diffs: Array<{ kind: string; key: string; text: string; visible: boolean }>
}

/** Verbose trace — all node fields for every diff, plus server timestamp and sequence. */
type UITraceEntryVerbose = {
  ms:        number
  seq:       number
  kind:      'ui'
  type:      string
  source_id: string
  text:      string
  server_ts: string | number
  diff_count: number
  diffs: Array<{ kind: string; key: string; node: DiffNode | null }>
}

type PermissionTraceEntry = {
  ms:         number
  kind:       'permission'
  permission: string
}

type ActionTraceEntry = { ms: number; kind: 'action' } & ActionEvent

type NavigationTraceEntry = { ms: number; kind: 'navigation' } & NavigationEvent

type TraceEntry =
  | UITraceEntry
  | UITraceEntryVerbose
  | PermissionTraceEntry
  | ActionTraceEntry
  | NavigationTraceEntry

// ── Fixture ───────────────────────────────────────────────────────────────────

type DeviceFixtures = {
  device: Device
  /** Auto fixture — collects all events during the test and saves to traces/<name>.json. */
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
 *
 * // Full detail for debugging — every node field, server timestamp, sequence:
 * export const test = makeTest({ verbose: true })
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
  /**
   * When true, each UI event entry includes all 13 AccessibilityNode fields
   * for every diff (instead of just text + visible), plus the daemon-side
   * timestamp and a sequence number.
   *
   * Useful for understanding which events fire during a flow and what the
   * node state looks like at each step — without any extra test code.
   *
   * @default false
   */
  verbose?: boolean
} = {}) {
  const { serial, scope = 'test', config = {}, traceDir = 'traces', verbose = false } = options

  return base.extend<DeviceFixtures>({
    device: [
      async ({}, use) => {
        const poolPortEnv = process.env.MOBLIGHT_POOL_PORT
        if (poolPortEnv) {
          // Pool mode: claim a device from the allocation server, connect to it,
          // then release it after the test so other workers can use it.
          const client = new PoolClient(parseInt(poolPortEnv, 10))
          const claimed = await client.claim()
          const device = await Device.connect(claimed.serial, { ...(config as object), port: claimed.port })
          try {
            await use(device)
          } finally {
            await device.disconnect()
            await client.release(claimed.serial)
          }
        } else {
          // Single-device mode: connect directly (original behaviour).
          const device = await Device.connect(serial, config)
          await use(device)
          await device.disconnect()
        }
      },
      { scope },
    ],

    // Runs automatically for every test — no need to declare it as a parameter.
    _trace: [
      async ({ device, task }, use) => {
        if (!traceDir) { await use(); return }

        const entries: TraceEntry[] = []
        const t0 = Date.now()
        let seq = 0

        const uiListener = verbose
          ? (event: UIEvent) => {
              entries.push({
                ms:         Date.now() - t0,
                seq:        seq++,
                kind:       'ui',
                type:       event.type,
                source_id:  event.source_id ?? '',
                text:       event.text ?? '',
                server_ts:  event.timestamp,
                diff_count: event.diffs?.length ?? 0,
                diffs: (event.diffs ?? []).map(d => ({
                  kind: d.kind,
                  key:  d.key,
                  node: d.node ? {
                    node_key:     d.node.node_key,
                    resource_id:  d.node.resource_id,
                    class_name:   d.node.class_name,
                    text:         d.node.text,
                    content_desc: d.node.content_desc,
                    bounds:       d.node.bounds,
                    clickable:    d.node.clickable,
                    focused:      d.node.focused,
                    visible:      d.node.visible,
                    enabled:      d.node.enabled,
                    checked:      d.node.checked,
                    editable:     d.node.editable,
                    scrollable:   d.node.scrollable,
                    content_hash: d.node.content_hash,
                  } : null,
                })),
              })
            }
          : (event: UIEvent) => {
              entries.push({
                ms:        Date.now() - t0,
                kind:      'ui',
                type:      event.type,
                source_id: event.source_id ?? '',
                text:      event.text ?? '',
                diffs: event.diffs?.map(d => ({
                  kind:    d.kind,
                  key:     d.key,
                  text:    d.node?.text ?? '',
                  visible: d.node?.visible ?? false,
                })) ?? [],
              })
            }

        const permissionListener = (dialog: PermissionDialog) => {
          entries.push({
            ms:         Date.now() - t0,
            kind:       'permission',
            permission: dialog.permission,
          })
        }

        const actionListener = (event: ActionEvent) => {
          entries.push({ ms: Date.now() - t0, kind: 'action', ...event })
        }

        const navigationListener = (event: NavigationEvent) => {
          entries.push({ ms: Date.now() - t0, kind: 'navigation', ...event })
        }

        device.on('*', uiListener)
        device.on('permission', permissionListener)
        device.on('action', actionListener)
        device.on('navigation', navigationListener)
        await use()
        device.off('*', uiListener)
        device.off('permission', permissionListener)
        device.off('action', actionListener)
        device.off('navigation', navigationListener)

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
