import { test as base, beforeAll, beforeEach, afterAll, afterEach, describe } from 'vitest'
import type { TestAPI } from 'vitest'
import { writeFileSync, mkdirSync } from 'fs'
import { join } from 'path'
import { Device, NavigationEvent } from './Device'
import { UIEvent } from './session/EventStream'
import { PermissionDialog } from './session/PermissionDialog'
import { ActionEvent } from './Locator'
import { MoblightConfig, TraceMode } from './config'
import { PoolClient } from './pool/PoolClient'
import AdmZip from 'adm-zip'

// ── Device listener helpers ───────────────────────────────────────────────────

/**
 * Event handlers that are registered on a device for the lifetime of the
 * fixture scope they're attached to (test / file / session).
 */
export type DeviceListeners = {
  /** Fires on every UI event (node diffs). */
  '*'?: (event: UIEvent) => void
  /** Fires when the app navigates to a new screen. */
  navigation?: (event: NavigationEvent) => void
  /** Fires after every user action (tap, type, scroll, …). */
  action?: (event: ActionEvent) => void
  /** Fires when the system shows a permission dialog. */
  permission?: (dialog: PermissionDialog) => void
}

function attachListeners(device: Device, listeners: DeviceListeners): void {
  if (listeners['*']) device.on('*', listeners['*'])
  if (listeners.navigation) device.on('navigation', listeners.navigation)
  if (listeners.action) device.on('action', listeners.action)
  if (listeners.permission) device.on('permission', listeners.permission)
}

function detachListeners(device: Device, listeners: DeviceListeners): void {
  if (listeners['*']) device.off('*', listeners['*'])
  if (listeners.navigation) device.off('navigation', listeners.navigation)
  if (listeners.action) device.off('action', listeners.action)
  if (listeners.permission) device.off('permission', listeners.permission)
}

// ── Worker-session store ───────────────────────────────────────────────────────
// One device per worker process when scope === 'session'. Keyed by serial
// (or '__default__'). The device is created on first use and lives until the
// worker's event loop drains (beforeExit). Forced termination (worker.terminate)
// skips cleanup — the OS closes the gRPC channel anyway.

const _sessionDevices = new Map<string, Device>()
const _sessionAfterHooks = new Map<string, () => Promise<void>>()
let _sessionCleanupRegistered = false

function _ensureSessionCleanup() {
  if (_sessionCleanupRegistered) return
  _sessionCleanupRegistered = true
  process.once('beforeExit', async () => {
    for (const hook of _sessionAfterHooks.values()) {
      await hook().catch(() => {})
    }
    _sessionAfterHooks.clear()
    for (const device of _sessionDevices.values()) {
      await device.disconnect().catch(() => {})
    }
    _sessionDevices.clear()
  })
}

type IndexEntry = {
  name: string
  status: string | undefined
  duration: number | undefined
  retries: number
  savedAt: number
  file?: string
}

// ── Default retry predicate ───────────────────────────────────────────────────

/**
 * Returns true for errors that are worth retrying — transient timing and
 * transport issues that are not caused by a real product bug.
 *
 * Assertion errors (wrong value, wrong state) are intentionally excluded:
 * retrying them masks real failures and wastes time.
 */
export function defaultShouldRetry(err: unknown): boolean {
  if (!(err instanceof Error)) return false
  // Vitest / Chai assertion failures → real bug, don't retry.
  if (err.name === 'AssertionError') return false
  // reset() already failed — retrying would just fail again.
  if (err.message.startsWith('reset() failed')) return false
  // Timeout from waitFor / waitForActionable / waitForEvent / idle.
  if (/timed?\s*out/i.test(err.message)) return true
  // gRPC transport errors.
  if (err.message.includes('UNAVAILABLE') || err.message.includes('DEADLINE_EXCEEDED')) return true
  // ADB / daemon connection errors.
  if (err.message.includes('Could not connect')) return true
  return false
}

// ── Trace entry types ─────────────────────────────────────────────────────────

type DiffNode = {
  node_key: string
  resource_id: string
  class_name: string
  text: string
  content_desc: string
  bounds: { left: number; top: number; right: number; bottom: number }
  clickable: boolean
  focused: boolean
  visible: boolean
  enabled: boolean
  checked: boolean
  editable: boolean
  scrollable: boolean
  content_hash: number
}

/** Standard trace — lightweight summary of each event. */
type UITraceEntry = {
  ms: number
  kind: 'ui'
  type: string
  source_id: string
  text: string
  diffs: Array<{ kind: string; key: string; text: string; visible: boolean }>
}

/** Verbose trace — all node fields for every diff, plus server timestamp and sequence. */
type UITraceEntryVerbose = {
  ms: number
  seq: number
  kind: 'ui'
  type: string
  source_id: string
  text: string
  server_ts: string | number
  diff_count: number
  diffs: Array<{ kind: string; key: string; node: DiffNode | null }>
}

type PermissionTraceEntry = {
  ms: number
  kind: 'permission'
  permission: string
}

type ActionTraceEntry = { ms: number; kind: 'action' } & ActionEvent

type NavigationTraceEntry = { ms: number; kind: 'navigation' } & NavigationEvent

type ScreenshotTraceEntry = {
  ms: number
  kind: 'screenshot'
  step: number // action index this follows; -1 = failure screenshot at test end
  file: string
}

type MetaEntry = {
  ms: 0
  kind: 'meta'
  test: string
  status: string | undefined
  duration: number | undefined
  retries: number
}

type PendingShot = { step: number; ms: number; promise: Promise<Buffer | null> }

type TraceEntry =
  | MetaEntry
  | UITraceEntry
  | UITraceEntryVerbose
  | PermissionTraceEntry
  | ActionTraceEntry
  | NavigationTraceEntry
  | ScreenshotTraceEntry

// ── Index helpers ─────────────────────────────────────────────────────────────

/**
 * Writes one entry to `{traceDir}/.index/{safeName}.json` then regenerates
 * `{traceDir}/index.html` by scanning every file in that directory.
 *
 * Using one file per test avoids concurrent-write conflicts when Vitest runs
 * multiple workers, each writing their own entry independently.
 */
function updateTraceIndex(traceDir: string, entry: IndexEntry): void {
  try {
    const indexDir = join(traceDir, '.index')
    mkdirSync(indexDir, { recursive: true })
    const safeName = entry.name
      .replace(/[^a-z0-9]+/gi, '_')
      .replace(/^_|_$/g, '')
      .toLowerCase()
    writeFileSync(join(indexDir, `${safeName}.json`), JSON.stringify(entry))
  } catch {
    // Index update is best-effort — never fail a test over it.
  }
}

// ── Fixture ───────────────────────────────────────────────────────────────────

type DeviceFixtures = {
  device: Device
  /** Auto fixture — collects all events during the test and saves to traces/<name>.json. */
  _trace: void
  /** Auto fixture — runs the reset callback before each test (always test-scoped). */
  _reset: void
}

/** Hooks and factory attached to every test object returned by `makeTest()`. */
type MoblightExtras = {
  /** Create a new test with per-file options (scope, reset, retries, etc.). */
  makeTest: (options?: MakeTestOptions) => MoblightTest
  /** Register a callback that runs once when the session device is first connected. Only meaningful with scope: 'session'. */
  beforeSession: (fn: (ctx: { device: Device }) => Promise<void>) => void
  /** Register a callback that runs once when the worker process exits. Only meaningful with scope: 'session'. */
  afterSession: (fn: (ctx: { device: Device }) => Promise<void>) => void
  beforeAll: typeof beforeAll
  beforeEach: typeof beforeEach
  afterAll: typeof afterAll
  afterEach: typeof afterEach
  describe: typeof describe
}

/** The full test API: device fixture + vitest hooks + `makeTest` factory. */
export type MoblightTest = TestAPI<DeviceFixtures> & MoblightExtras

type MultiDeviceFixtures<Names extends readonly string[]> = {
  [K in Names[number]]: Device
} & {
  _devicesMap: Map<string, Device>
  _trace: void
  _reset: void
}

/** Multi-device test API with named device fixtures. */
export type MultiDeviceTest<Names extends readonly string[]> = TestAPI<MultiDeviceFixtures<Names>> & MoblightExtras

export type MakeTestOptions = {
  /** Device serial to connect to. Omit to use the first detected device. */
  serial?: string
  /**
   * Device lifetime within the test run.
   * - `'test'` (default) — fresh connection per test; maximum isolation.
   * - `'file'` — one connection shared across all tests in the file.
   * - `'session'` — one connection per worker process, shared across all files
   *   that worker runs. Use with `beforeSession`/`afterSession` for one-time setup.
   */
  scope?: 'test' | 'file' | 'session'
  /** Moblight or legacy timeout config passed to Device.connect(). */
  config?: MoblightConfig | { timeout?: number }
  /**
   * Directory (relative to cwd) where per-test trace files are written.
   * Defaults to `'traces'`. Pass `false` to disable tracing entirely.
   */
  traceDir?: string | false
  /**
   * When to save a trace for a test.
   * @default 'on'
   */
  traceMode?: TraceMode
  /**
   * When true, each UI event entry includes all 13 AccessibilityNode fields
   * for every diff, plus daemon-side timestamp and sequence number.
   * @default false
   */
  verbose?: boolean
  /**
   * When to capture screenshots.
   * @default 'on-failure'
   */
  screenshots?: 'off' | 'on-failure' | 'on-action'
  /**
   * Event handlers attached to the device for the lifetime of the fixture scope.
   * - `'test'` scope — registered before each test, removed after.
   * - `'file'` scope — registered once when the file's device connects, removed on disconnect.
   * - `'session'` scope — registered once when the worker's device connects, live until process exit.
   */
  listeners?: DeviceListeners
  /** Called before every test (and every retry) with the connected device. */
  reset?: (device: Device) => Promise<void>
  /**
   * Called before `reset()`. If it returns `true` the reset is skipped entirely —
   * useful when the device is already in the expected starting state and a full
   * reset would waste time.
   */
  skipResetIf?: (device: Device) => Promise<boolean>
  /**
   * Called at the start of every test setup, before `reset()`. Should throw if
   * the device is not in a valid starting state (e.g. a previous test leaked a
   * modal or navigated away). Failures are surfaced as "state leak" errors so
   * the offending test is easy to identify.
   */
  stateCheck?: (device: Device) => Promise<void>
  /** Number of retry attempts on transient errors. @default 0 */
  retries?: number
  /** Override which errors trigger a retry. */
  retryOn?: (err: unknown) => boolean
  /** Called once when the session device is first connected. Only runs with scope: 'session'. */
  beforeSession?: (ctx: { device: Device }) => Promise<void>
  /** Called once when the worker exits. Only runs with scope: 'session'. */
  afterSession?: (ctx: { device: Device }) => Promise<void>
  /**
   * Named devices for cross-device tests. Requires a running AllocationServer
   * (pool mode). Each name becomes a fixture: `async ({ sender, receiver }) => {}`.
   * Only `scope: 'test'` is supported for multi-device.
   */
  devices?: readonly string[]
  /** ADB serials by device name — only needed in non-pool mode (rare). */
  serials?: Record<string, string>
}

/**
 * Strongly-typed options for multi-device tests. `reset`, `skipResetIf`, and
 * `stateCheck` receive a record of all named devices instead of a single device.
 */
export type MultiDeviceMakeTestOptions<Names extends readonly string[]> = Omit<
  MakeTestOptions,
  'serial' | 'scope' | 'beforeSession' | 'afterSession' | 'reset' | 'skipResetIf' | 'stateCheck' | 'devices' | 'serials'
> & {
  devices: Names
  serials?: Record<Names[number], string>
  reset?: (devices: { [K in Names[number]]: Device }) => Promise<void>
  skipResetIf?: (devices: { [K in Names[number]]: Device }) => Promise<boolean>
  stateCheck?: (devices: { [K in Names[number]]: Device }) => Promise<void>
}

/**
 * Options that can be set globally. `scope`, `reset`, `beforeSession`,
 * `afterSession`, `devices`, and `serials` are intentionally excluded — they are
 * per-file concerns that don't have a meaningful global default.
 */
export type GlobalTestOptions = Omit<MakeTestOptions, 'scope' | 'reset' | 'skipResetIf' | 'beforeSession' | 'afterSession' | 'devices' | 'serials'>

/** Module-level defaults merged with every `makeTest()` call. */
let _globalDefaults: GlobalTestOptions = {}

/**
 * Set project-wide defaults for all `makeTest()` and `test.makeTest()` calls.
 *
 * Call this in a Vitest `setupFiles` entry before any test files are run.
 * `scope` and `reset` are intentionally not configurable here — use
 * `test.makeTest()` in the individual test file instead.
 *
 * @example
 * // vitest.setup.ts
 * import { configureTest } from '@moblight/client'
 * configureTest({ retries: 2, traceMode: 'retain-on-failure' })
 */
export function configureTest(opts: GlobalTestOptions): void {
  _globalDefaults = { ..._globalDefaults, ...opts }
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
export function makeTest<const Names extends readonly string[]>(
  options: MultiDeviceMakeTestOptions<Names>
): MultiDeviceTest<Names>
export function makeTest(options?: MakeTestOptions): MoblightTest
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function makeTest(options: any = {}): MoblightTest | MultiDeviceTest<readonly string[]> {
  // Priority: explicit options > _globalDefaults > env vars > built-in defaults.
  const envTraceMode = process.env.MOBLIGHT_TRACE_MODE as TraceMode | undefined
  const envScreenshots = process.env.MOBLIGHT_SCREENSHOTS as 'off' | 'on-failure' | 'on-action' | undefined
  const envTraceDir = process.env.MOBLIGHT_TRACE_DIR
  const envRetries = process.env.MOBLIGHT_RETRIES != null ? parseInt(process.env.MOBLIGHT_RETRIES, 10) : undefined
  const envVerbose = process.env.MOBLIGHT_VERBOSE === 'true' ? true : process.env.MOBLIGHT_VERBOSE === 'false' ? false : undefined

  const merged = { ..._globalDefaults, ...options }

  // ── Multi-device branch ──────────────────────────────────────────────────────
  if (Array.isArray(merged.devices) && merged.devices.length >= 2) {
    const deviceNames = merged.devices as readonly string[]
    const {
      serials: serialsOption = {} as Record<string, string>,
      config = {},
      traceDir = envTraceDir ?? 'results/traces',
      traceMode = envTraceMode ?? 'on',
      verbose = envVerbose ?? false,
      screenshots = envScreenshots ?? 'on-failure',
      listeners,
      reset,
      skipResetIf,
      stateCheck,
      retries = envRetries ?? 0,
      retryOn,
    } = merged
    const poolPortEnv = process.env.MOBLIGHT_POOL_PORT
    const retryState = { count: 0 }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const fixtureSpec: Record<string, any> = {}

    // _devicesMap: atomically claims all devices and holds connections.
    // Named device fixtures and auto fixtures all depend on this so teardown
    // order is correct: trace/reset → named devices → _devicesMap (disconnects).
    fixtureSpec['_devicesMap'] = [
      async ({}, use: (m: Map<string, Device>) => Promise<void>) => {
        if (!poolPortEnv && deviceNames.length > 1) {
          throw new Error(
            '[moblight] Multi-device requires a running AllocationServer. ' +
              'Start it in globalSetup and set MOBLIGHT_POOL_PORT.'
          )
        }
        const devicesMap = new Map<string, Device>()
        if (poolPortEnv) {
          const client = new PoolClient(parseInt(poolPortEnv, 10))
          const poolStatus = await client.status()
          if (poolStatus.length < deviceNames.length) {
            const err = new Error(
              `[moblight] Multi-device test needs ${deviceNames.length} devices but the pool only has ` +
                `${poolStatus.length} registered. Add more devices to your setup.`
            )
            err.stack = err.message
            throw err
          }
          const claimed = await client.claimBatch(deviceNames.length)
          for (let i = 0; i < deviceNames.length; i++) {
            const c = claimed[i]!
            const d = await Device.connect(c.serial, { ...(config as object), port: c.port })
            devicesMap.set(deviceNames[i]!, d)
          }
          if (listeners) for (const d of devicesMap.values()) attachListeners(d, listeners)
          try {
            await use(devicesMap)
          } finally {
            if (listeners) for (const d of devicesMap.values()) detachListeners(d, listeners)
            for (const d of devicesMap.values()) await d.disconnect().catch(() => {})
            for (const c of claimed) await client.release(c.serial).catch(() => {})
          }
        } else {
          for (const name of deviceNames) {
            const d = await Device.connect(serialsOption[name], config)
            devicesMap.set(name, d)
          }
          if (listeners) for (const d of devicesMap.values()) attachListeners(d, listeners)
          try {
            await use(devicesMap)
          } finally {
            if (listeners) for (const d of devicesMap.values()) detachListeners(d, listeners)
            for (const d of devicesMap.values()) await d.disconnect().catch(() => {})
          }
        }
      },
      { scope: 'test' },
    ]

    // Named device fixtures — each extracts its device from _devicesMap.
    // new Function is required so Vitest sees '_devicesMap' in the parameter list
    // when it parses fn.toString() to resolve fixture dependencies.
    for (const name of deviceNames) {
      fixtureSpec[name] = [
        // eslint-disable-next-line no-new-func
        new Function('n', `return async function({ _devicesMap }, use) { await use(_devicesMap.get(n)) }`)(name),
        { scope: 'test' },
      ]
    }

    // _trace: registers listeners on every device and writes per-device zip files.
    fixtureSpec['_trace'] = [
      async (
        { _devicesMap, task }: { _devicesMap: Map<string, Device>; task: { name: string; file?: { filepath?: string }; result?: { state?: string; duration?: number } } },
        use: () => Promise<void>
      ) => {
        for (const d of _devicesMap.values()) d.testFilepath = task.file?.filepath
        if (!traceDir || traceMode === 'off') { await use(); return }

        type DevState = { entries: TraceEntry[]; pendingShots: PendingShot[]; t0: number; seq: number; actionStep: number }
        const deviceState = new Map<string, DevState>()
        const cleanups: Array<() => void> = []

        for (const [devName, device] of _devicesMap) {
          const state: DevState = { entries: [], pendingShots: [], t0: Date.now(), seq: 0, actionStep: 0 }
          deviceState.set(devName, state)

          const uiListener = verbose
            ? (event: UIEvent) => {
                state.entries.push({
                  ms: Date.now() - state.t0, seq: state.seq++, kind: 'ui',
                  type: event.type, source_id: event.source_id ?? '', text: event.text ?? '',
                  server_ts: event.timestamp, diff_count: event.diffs?.length ?? 0,
                  diffs: (event.diffs ?? []).map((d) => ({
                    kind: d.kind, key: d.key,
                    node: d.node ? {
                      node_key: d.node.node_key, resource_id: d.node.resource_id,
                      class_name: d.node.class_name, text: d.node.text,
                      content_desc: d.node.content_desc, bounds: d.node.bounds,
                      clickable: d.node.clickable, focused: d.node.focused,
                      visible: d.node.visible, enabled: d.node.enabled,
                      checked: d.node.checked, editable: d.node.editable,
                      scrollable: d.node.scrollable, content_hash: d.node.content_hash,
                    } : null,
                  })),
                })
              }
            : (event: UIEvent) => {
                state.entries.push({
                  ms: Date.now() - state.t0, kind: 'ui',
                  type: event.type, source_id: event.source_id ?? '', text: event.text ?? '',
                  diffs: event.diffs?.map((d) => ({ kind: d.kind, key: d.key, text: d.node?.text ?? '', visible: d.node?.visible ?? false })) ?? [],
                })
              }

          const permissionListener = (dialog: PermissionDialog) => {
            state.entries.push({ ms: Date.now() - state.t0, kind: 'permission', permission: dialog.permission })
          }
          const actionListener = (event: ActionEvent) => {
            const step = state.actionStep++
            state.entries.push({ ms: Date.now() - state.t0, kind: 'action', ...event })
            if (screenshots === 'on-action') {
              state.pendingShots.push({ step, ms: Date.now() - state.t0, promise: device.screenshot().catch(() => null) })
            }
          }
          const navigationListener = (event: NavigationEvent) => {
            state.entries.push({ ms: Date.now() - state.t0, kind: 'navigation', ...event })
          }

          device.on('*', uiListener)
          device.on('permission', permissionListener)
          device.on('action', actionListener)
          device.on('navigation', navigationListener)
          cleanups.push(() => {
            device.off('*', uiListener)
            device.off('permission', permissionListener)
            device.off('action', actionListener)
            device.off('navigation', navigationListener)
          })
        }

        await use()
        for (const cleanup of cleanups) cleanup()

        const testState = task.result?.state
        const shouldSave =
          traceMode === 'on' ? true
          : traceMode === 'retain-on-failure' && testState === 'fail' ? true
          : traceMode === 'on-first-retry' && retryState.count >= 1 ? true
          : false
        if (!shouldSave) return

        const safeName = task.name.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '').toLowerCase()
        mkdirSync(traceDir, { recursive: true })

        for (const [devName, state] of deviceState) {
          const device = _devicesMap.get(devName)!
          if (testState === 'fail' && screenshots !== 'off') {
            const failMs = Date.now() - state.t0
            const failBuf = await device.screenshot().catch(() => null)
            if (failBuf) state.pendingShots.push({ step: -1, ms: failMs, promise: Promise.resolve(failBuf) })
          }
          state.entries.unshift({ ms: 0, kind: 'meta', test: task.name, status: testState, duration: Date.now() - state.t0, retries: retryState.count } satisfies MetaEntry)
          const screenshotBuffers = new Map<string, Buffer>()
          await Promise.all(
            state.pendingShots.map(({ step, ms, promise }) =>
              promise.then((buf) => {
                if (!buf) return
                const file = `screenshots/${step === -1 ? 'failure' : step}.jpg`
                state.entries.push({ ms, kind: 'screenshot', step, file })
                screenshotBuffers.set(file, buf)
              })
            )
          )
          state.entries.sort((a, b) => a.ms - b.ms)
          const zip = new AdmZip()
          zip.addFile('trace.json', Buffer.from(JSON.stringify(state.entries, null, 2)))
          for (const [file, buf] of screenshotBuffers) zip.addFile(file, buf)
          zip.writeZip(join(traceDir, `${safeName}_${devName}.zip`))
        }

        updateTraceIndex(traceDir, {
          name: task.name, file: task.file?.filepath,
          status: testState, duration: task.result?.duration,
          retries: retryState.count, savedAt: Date.now(),
        })
      },
      { auto: true },
    ]

    // _reset: runs stateCheck and reset on all devices before each test.
    fixtureSpec['_reset'] = [
      async ({ _devicesMap }: { _devicesMap: Map<string, Device> }, use: () => Promise<void>) => {
        const devicesRecord = Object.fromEntries(_devicesMap) as Record<string, Device>
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const callFn = (fn: unknown, arg: unknown) => (fn as any)(arg)
        if (stateCheck) {
          try {
            await callFn(stateCheck, devicesRecord)
          } catch (err) {
            const msg = `stateCheck() failed — previous test may have left bad state: ${(err as Error).message ?? err}`
            if (err instanceof Error) { err.message = msg; throw err }
            throw new Error(msg)
          }
        }
        if (reset) {
          const skip = skipResetIf ? await callFn(skipResetIf, devicesRecord) as boolean : false
          if (!skip) {
            try {
              await callFn(reset, devicesRecord)
            } catch (err) {
              const msg = `reset() failed before test — ${(err as Error).message ?? err}`
              if (err instanceof Error) { err.message = msg; throw err }
              throw new Error(msg)
            }
          }
        }
        await use()
      },
      { auto: true },
    ]

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const mt = base.extend<MultiDeviceFixtures<readonly string[]>>(fixtureSpec as any)

    const multiHelpers = {
      makeTest: (overrides: MakeTestOptions = {}) =>
        makeTest({ devices: merged.devices, serials: serialsOption, config, traceDir, traceMode, verbose, screenshots, listeners, reset, skipResetIf, stateCheck, retries, retryOn, ...overrides } as MultiDeviceMakeTestOptions<typeof deviceNames>),
      beforeSession: (_fn: (ctx: { device: Device }) => Promise<void>) => {},
      afterSession: (_fn: (ctx: { device: Device }) => Promise<void>) => {},
      beforeAll,
      beforeEach,
      afterAll,
      afterEach,
      describe,
    } as const

    if (!retries) {
      return new Proxy(mt, {
        get(target, prop: string) {
          if (prop in multiHelpers) return multiHelpers[prop as keyof typeof multiHelpers]
          return Reflect.get(target, prop)
        },
      }) as MultiDeviceTest<readonly string[]>
    }

    const shouldRetryMulti = retryOn ?? defaultShouldRetry

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const makeMultiRetryBody = (fn: (...args: any[]) => Promise<void>) =>
      async function (this: unknown, ...args: Parameters<typeof fn>) {
        const fixtureArgs = args[0] as Record<string, unknown>
        const devices = deviceNames.map((n) => fixtureArgs[n] as Device)
        for (let attempt = 0; ; attempt++) {
          if (devices.some((d) => d.crashed)) throw new Error('[moblight] daemon crashed — instrumentation process exited unexpectedly')
          retryState.count = attempt
          try {
            return await fn.apply(this, args)
          } catch (err) {
            if (devices.some((d) => d.crashed)) throw err
            if (attempt >= retries || !shouldRetryMulti(err)) throw err
            process.stderr.write(`[moblight] retry ${attempt + 1}/${retries} — ${(err as Error).message}\n`)
            if (reset) {
              const devicesRecord = Object.fromEntries(deviceNames.map((n, i) => [n, devices[i]!])) as Record<string, Device>
              try {
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                await (reset as any)(devicesRecord)
              } catch (e) {
                throw new Error(`reset() failed during retry ${attempt + 1}: ${(e as Error).message}`)
              }
            }
          }
        }
      }

    return new Proxy(mt, {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      apply(target, thisArg, [name, fn, opts]) { return Reflect.apply(target as any, thisArg, [name, makeMultiRetryBody(fn), opts]) },
      get(target, prop: string) {
        if (prop in multiHelpers) return multiHelpers[prop as keyof typeof multiHelpers]
        const val = Reflect.get(target, prop)
        if (typeof val !== 'function' || prop === 'extend' || prop === 'each') return val
        return new Proxy(val, {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          apply(subTarget, subThis, args: any[]) {
            if (typeof args[1] === 'function') args[1] = makeMultiRetryBody(args[1])
            return Reflect.apply(subTarget, subThis, args)
          },
        })
      },
    }) as MultiDeviceTest<readonly string[]>
  }

  // ── Single-device branch ─────────────────────────────────────────────────────
  const {
    serial,
    scope = 'test',
    config = {},
    traceDir = envTraceDir ?? 'results/traces',
    traceMode = envTraceMode ?? 'on',
    verbose = envVerbose ?? false,
    screenshots = envScreenshots ?? 'on-failure',
    listeners,
    reset,
    skipResetIf,
    stateCheck,
    retries = envRetries ?? 0,
    retryOn,
    beforeSession,
    afterSession,
  } = merged

  // Mutable so test.beforeSession()/afterSession() can register hooks after makeTest() returns.
  const sessionHooks = { before: beforeSession, after: afterSession }

  // Shared retry counter — updated by makeRetryBody so _trace can read it.
  const retryState = { count: 0 }

  const t = base.extend<DeviceFixtures>({
    device: [
      async ({}, use) => {
        const poolPortEnv = process.env.MOBLIGHT_POOL_PORT

        if (scope === 'session') {
          // Session scope: one device per worker process, shared across all files.
          // The device is stored in _sessionDevices and disconnected via beforeExit.
          const key = serial ?? '__default__'
          let device = _sessionDevices.get(key)
          if (!device) {
            _ensureSessionCleanup()
            if (poolPortEnv) {
              const client = new PoolClient(parseInt(poolPortEnv, 10))
              const claimed = await client.claim()
              device = await Device.connect(claimed.serial, { ...(config as object), port: claimed.port })
              _sessionAfterHooks.set(key, async () => {
                await sessionHooks.after?.({ device: device! }).catch(() => {})
                await device!.disconnect()
                await client.release(claimed.serial)
              })
            } else {
              device = await Device.connect(serial, config)
              _sessionAfterHooks.set(key, async () => {
                await sessionHooks.after?.({ device: device! }).catch(() => {})
                await device!.disconnect()
              })
            }
            _sessionDevices.set(key, device)
            if (listeners) attachListeners(device, listeners)
            await sessionHooks.before?.({ device })
          }
          await use(device)
          // Don't disconnect — device lives for the worker lifetime.
        } else if (poolPortEnv) {
          // Pool mode: claim a device from the allocation server, connect to it,
          // then release it after the test so other workers can use it.
          const client = new PoolClient(parseInt(poolPortEnv, 10))
          const claimed = await client.claim()
          const device = await Device.connect(claimed.serial, { ...(config as object), port: claimed.port })
          if (listeners) attachListeners(device, listeners)
          try {
            await use(device)
          } finally {
            if (listeners) detachListeners(device, listeners)
            await device.disconnect()
            await client.release(claimed.serial)
          }
        } else {
          // Single-device mode: connect directly (original behaviour).
          const device = await Device.connect(serial, config)
          if (listeners) attachListeners(device, listeners)
          try {
            await use(device)
          } finally {
            if (listeners) detachListeners(device, listeners)
            await device.disconnect()
          }
        }
      },
      { scope: scope === 'session' ? 'file' : scope },
    ],

    // Runs automatically for every test — no need to declare it as a parameter.
    _trace: [
      async ({ device, task }, use) => {
        device.testFilepath = task.file?.filepath
        if (!traceDir || traceMode === 'off') {
          await use()
          return
        }

        const entries: TraceEntry[] = []
        const t0 = Date.now()
        let seq = 0
        let actionStep = 0

        const pendingShots: PendingShot[] = []

        const uiListener = verbose
          ? (event: UIEvent) => {
              entries.push({
                ms: Date.now() - t0,
                seq: seq++,
                kind: 'ui',
                type: event.type,
                source_id: event.source_id ?? '',
                text: event.text ?? '',
                server_ts: event.timestamp,
                diff_count: event.diffs?.length ?? 0,
                diffs: (event.diffs ?? []).map((d) => ({
                  kind: d.kind,
                  key: d.key,
                  node: d.node
                    ? {
                        node_key: d.node.node_key,
                        resource_id: d.node.resource_id,
                        class_name: d.node.class_name,
                        text: d.node.text,
                        content_desc: d.node.content_desc,
                        bounds: d.node.bounds,
                        clickable: d.node.clickable,
                        focused: d.node.focused,
                        visible: d.node.visible,
                        enabled: d.node.enabled,
                        checked: d.node.checked,
                        editable: d.node.editable,
                        scrollable: d.node.scrollable,
                        content_hash: d.node.content_hash,
                      }
                    : null,
                })),
              })
            }
          : (event: UIEvent) => {
              entries.push({
                ms: Date.now() - t0,
                kind: 'ui',
                type: event.type,
                source_id: event.source_id ?? '',
                text: event.text ?? '',
                diffs:
                  event.diffs?.map((d) => ({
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
          const step = actionStep++
          entries.push({ ms: Date.now() - t0, kind: 'action', ...event })
          if (screenshots === 'on-action') {
            pendingShots.push({
              step,
              ms: Date.now() - t0,
              promise: device.screenshot().catch(() => null),
            })
          }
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

        // Decide whether to persist based on traceMode.
        const testState = task.result?.state
        const shouldSave =
          traceMode === 'on'
            ? true
            : traceMode === 'retain-on-failure' && testState === 'fail'
              ? true
              : traceMode === 'on-first-retry' && retryState.count >= 1
                ? true
                : false

        if (!shouldSave) return

        // Capture a failure screenshot when the test failed, unless screenshots
        // are fully disabled. 'on-failure' and 'on-action' both get this.
        if (testState === 'fail' && screenshots !== 'off') {
          const failMs = Date.now() - t0
          const failBuf = await device.screenshot().catch(() => null)
          if (failBuf) {
            pendingShots.push({ step: -1, ms: failMs, promise: Promise.resolve(failBuf) })
          }
        }

        const safeName = task.name
          .replace(/[^a-z0-9]+/gi, '_')
          .replace(/^_|_$/g, '')
          .toLowerCase()

        // Prepend meta entry so viewers can display test summary without extra bookkeeping.
        entries.unshift({
          ms: 0,
          kind: 'meta',
          test: task.name,
          status: testState,
          duration: Date.now() - t0,
          retries: retryState.count,
        } satisfies MetaEntry)

        // Resolve all pending screenshots, then bundle everything into a single zip.
        const screenshotBuffers = new Map<string, Buffer>()
        await Promise.all(
          pendingShots.map(({ step, ms, promise }) =>
            promise.then((buf) => {
              if (!buf) return
              const file = `screenshots/${step === -1 ? 'failure' : step}.jpg`
              entries.push({ ms, kind: 'screenshot', step, file })
              screenshotBuffers.set(file, buf)
            })
          )
        )
        entries.sort((a, b) => a.ms - b.ms)

        const zip = new AdmZip()
        zip.addFile('trace.json', Buffer.from(JSON.stringify(entries, null, 2)))
        for (const [file, buf] of screenshotBuffers) zip.addFile(file, buf)

        mkdirSync(traceDir, { recursive: true })
        zip.writeZip(join(traceDir, `${safeName}.zip`))
        updateTraceIndex(traceDir, {
          name: task.name,
          file: task.file?.filepath,
          status: testState,
          duration: task.result?.duration,
          retries: retryState.count,
          savedAt: Date.now(),
        })
      },
      { auto: true },
    ],

    // Runs before every individual test, regardless of the device scope.
    // Declared after _trace so reset events are captured in the trace file.
    _reset: [
      async ({ device }, use) => {
        if (stateCheck) {
          try {
            await stateCheck(device)
          } catch (err) {
            const msg = `stateCheck() failed — previous test may have left bad state: ${(err as Error).message ?? err}`
            if (err instanceof Error) {
              err.message = msg
              throw err
            }
            throw new Error(msg)
          }
        }
        if (reset) {
          const skip = skipResetIf ? await skipResetIf(device) : false
          if (!skip) {
            try {
              await reset(device)
            } catch (err) {
              const msg = `reset() failed before test — ${(err as Error).message ?? err}`
              if (err instanceof Error) {
                err.message = msg
                throw err
              }
              throw new Error(msg)
            }
          }
        }
        await use()
      },
      { auto: true },
    ],
  })

  // ── Helpers attached to every test object ──────────────────────────────────
  // These are exposed on the proxy so that `import { test } from '...'` is the
  // only import users need.
  const helpers = {
    makeTest: (overrides: MakeTestOptions = {}) =>
      makeTest({ serial, scope, config, traceDir, traceMode, verbose, screenshots, listeners, reset, skipResetIf, stateCheck, retries, retryOn, beforeSession, afterSession, ...overrides }),
    beforeSession: (fn: (ctx: { device: Device }) => Promise<void>) => { sessionHooks.before = fn },
    afterSession: (fn: (ctx: { device: Device }) => Promise<void>) => { sessionHooks.after = fn },
    beforeAll,
    beforeEach,
    afterAll,
    afterEach,
    describe,
  } as const

  // ── Retry wrapper ───────────────────────────────────────────────────────────
  // No retries → simple proxy that only adds helpers on property access.
  if (!retries) {
    return new Proxy(t, {
      get(target, prop: string) {
        if (prop in helpers) return helpers[prop as keyof typeof helpers]
        return Reflect.get(target, prop)
      },
    }) as MoblightTest
  }

  const shouldRetry = retryOn ?? defaultShouldRetry

  /**
   * Wraps a test body function so that retryable failures are caught and
   * the body is re-executed (with a reset) up to `retries` more times.
   * Fixture args (including `device`) are forwarded unchanged.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const makeRetryBody = (fn: (...args: any[]) => Promise<void>) =>
    async function (this: unknown, ...args: Parameters<typeof fn>) {
      const { device } = args[0] as { device: Device }
      for (let attempt = 0; ; attempt++) {
        if (device.crashed) throw new Error('[moblight] daemon crashed — instrumentation process exited unexpectedly')
        retryState.count = attempt
        try {
          return await fn.apply(this, args)
        } catch (err) {
          // Don't retry if the daemon crashed — it won't recover within the test run.
          if (device.crashed) throw err
          if (attempt >= retries || !shouldRetry(err)) throw err
          process.stderr.write(`[moblight] retry ${attempt + 1}/${retries} — ${(err as Error).message}\n`)
          if (reset) {
            try {
              await reset(device)
            } catch (e) {
              throw new Error(`reset() failed during retry ${attempt + 1}: ${(e as Error).message}`)
            }
          }
        }
      }
    }

  // Proxy intercepts direct calls and named variants (.only, .skip, …).
  // .extend is left unwrapped (creates new fixtures, not a test body).
  // .each is left unwrapped (two-call signature; wrap the inner fn there if needed).
  return new Proxy(t, {
    apply(target, thisArg, [name, fn, opts]) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return Reflect.apply(target as any, thisArg, [name, makeRetryBody(fn), opts])
    },
    get(target, prop: string) {
      if (prop in helpers) return helpers[prop as keyof typeof helpers]
      const val = Reflect.get(target, prop)
      if (typeof val !== 'function' || prop === 'extend' || prop === 'each') return val
      return new Proxy(val, {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        apply(subTarget, subThis, args: any[]) {
          if (typeof args[1] === 'function') args[1] = makeRetryBody(args[1])
          return Reflect.apply(subTarget, subThis, args)
        },
      })
    },
  }) as MoblightTest
}

/** Pre-built test with default settings (per-test device, first available serial). */
export const test = makeTest()
export { expect } from './expect'
