import { test as base, beforeAll, beforeEach, afterAll, afterEach, describe } from 'vitest'
import type { TestAPI } from 'vitest'
import { writeFileSync, mkdirSync } from 'fs'
import { join } from 'path'
import { performance } from 'perf_hooks'
import { Device, NavigationEvent, SystemEvent } from './Device.js'
import { UIEvent } from './session/EventStream.js'
import { PermissionDialog } from './session/PermissionDialog.js'
import { ActionEvent } from './Locator.js'
import { MoblightConfig, TraceMode } from './config.js'
import { PoolClient } from './pool/PoolClient.js'
import { NO_DEVICES_ERROR } from './pool/AllocationServer.js'
import { Diagnostics } from './diag/Diagnostics.js'
import {
  CAPTURE_SCREEN,
  CHECK_REQUESTS,
  ENABLE_API,
  END_TEST,
  HOLD_REQUESTS,
  RECORD_REQUEST,
  setTestFilepath,
} from './internal.js'
import type { NetworkEvent } from './api/MockServer.js'
import { RequestClient } from './api/RequestClient.js'
import { requestConfigFromEnv } from './api/config.js'
import type { DiagnosticEvent } from './generated/device.js'
import AdmZip from 'adm-zip'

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

type IndexEntry = {
  /** Base name of the trace zip: unique per file, describe chain, test, retry attempt and device. */
  id: string
  name: string
  /** Serial of the device the trace was recorded on. */
  device?: string
  status: string | undefined
  duration: number | undefined
  retries: number
  savedAt: number
  file?: string
}

/**
 * Returns true for errors that are worth retrying - transport issues between
 * the test and the daemon, which say nothing about the app under test.
 *
 * Element and assertion timeouts are excluded: a missing element, a failed
 * expectation, or an app that crashed all surface as timeouts, and retrying
 * them hides real failures. Pass `retryOn` to opt back in.
 */
export function defaultShouldRetry(err: unknown): boolean {
  if (!(err instanceof Error)) return false
  // Vitest / Chai assertion failures → real bug, don't retry.
  if (err.name === 'AssertionError') return false
  // reset() already failed - retrying would just fail again.
  if (err.message.startsWith('reset() failed')) return false
  // gRPC transport errors.
  if (err.message.includes('UNAVAILABLE') || err.message.includes('DEADLINE_EXCEEDED')) return true
  // ADB / daemon connection errors.
  if (err.message.includes('Could not connect')) return true
  return false
}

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

/** Standard trace - lightweight summary of each event. */
type UITraceEntry = {
  ms: number
  kind: 'ui'
  type: string
  source_id: string
  text: string
  diffs: Array<{ kind: string; key: string; text: string; visible: boolean }>
}

/** Verbose trace - all node fields for every diff, plus server timestamp and sequence. */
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

type SystemTraceEntry = { ms: number; kind: 'system' } & SystemEvent

type NetworkTraceEntry = { ms: number; kind: 'network' } & NetworkEvent

type ScreenshotTraceEntry = {
  ms: number
  kind: 'screenshot'
  step: number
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
  | SystemTraceEntry
  | NetworkTraceEntry
  | ScreenshotTraceEntry

function slug(s: string): string {
  return s
    .replace(/[^a-z0-9]+/gi, '_')
    .replace(/^_|_$/g, '')
    .toLowerCase()
}

/**
 * The trace's file name. Built from Vitest's full name (file path, describe
 * chain, test name), so same-named tests in different files or describe blocks
 * do not overwrite each other; each retry attempt gets its own.
 */
function traceId(task: TaskInfo, retryCount: number): string {
  const base = slug(task.fullName ?? task.name)
  return retryCount > 0 ? `${base}_retry${retryCount}` : base
}

function updateTraceIndex(traceDir: string, entry: IndexEntry): void {
  try {
    const indexDir = join(traceDir, '.index')
    mkdirSync(indexDir, { recursive: true })
    writeFileSync(join(indexDir, `${entry.id}.json`), JSON.stringify(entry))
  } catch {}
}

type DeviceFixtures = {
  device: Device
  /** Sends HTTP requests from the test; they appear in the trace next to the app's. */
  request: RequestClient
  _connection: Device
  _needsDevice: void
  _run: TestRun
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
  request: RequestClient
  _devicesMap: Map<string, Device>
  _needsDevice: void
  _run: TestRun
}

/** Multi-device test API with named device fixtures. */
export type MultiDeviceTest<Names extends readonly string[]> = TestAPI<MultiDeviceFixtures<Names>> & MoblightExtras

export type MakeTestOptions = {
  serial?: string
  /**
   * Device lifetime within the test run.
   * - `'test'` (default) - fresh connection per test; maximum isolation.
   * - `'file'` - one connection shared across all tests in the file.
   * - `'session'` - one connection per worker process, shared across all files
   *   that worker runs. Use with `beforeSession`/`afterSession` for one-time setup.
   */
  scope?: 'test' | 'file' | 'session'
  /** Moblight config - only `daemon.timeout` and `daemon.port` are read. */
  config?: MoblightConfig
  /**
   * Directory (relative to cwd) where per-test trace files are written.
   * Defaults to `'traces'`. Pass `false` to disable tracing entirely.
   */
  traceDir?: string | false
  /**
   * When to save a trace for a test.
   *
   * - `'off'`        - never save a trace
   * - `'on'`         - save every test's trace
   * - `'on-failure'` - save only failing tests' traces
   * - `'on-retry'`   - save the trace of each retry attempt
   *
   * @default 'on-failure'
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
   * - `'test'` scope - registered before each test, removed after.
   * - `'file'` scope - registered once when the file's device connects, removed on disconnect.
   * - `'session'` scope - registered once when the worker's device connects, live until process exit.
   */
  listeners?: DeviceListeners
  /** Called before every test (and every retry) with the connected device. */
  reset?: (device: Device) => Promise<void>
  /**
   * Called before `reset()`. If it returns `true` the reset is skipped entirely -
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
  /**
   * Point the app at moblight's mock server: every cold launch in these tests
   * (`launchApp`, `resetApp`, also inside `reset`) passes the server's URL as
   * the `baseUrl` launch extra. Use `device.route()` to answer requests.
   *
   * `routes` adds routes before every test's `reset()`, for apps that call
   * their API as they start:
   *
   * @example
   * makeTest({
   *   api: { routes: (device) => device.route('GET /config', { json: { feed: true } }) },
   *   reset: (device) => device.resetApp(APP),
   * })
   * @default false
   */
  api?: boolean | ApiOptions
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
  /** ADB serials by device name - only needed in non-pool mode (rare). */
  serials?: Record<string, string>
}

export type ApiOptions = {
  /** Adds routes before each test's `reset()` - called once per device. */
  routes?: (device: Device) => void | Promise<void>
  /**
   * Proxy mode for these tests, in place of moblight.config's `api.proxy`: the
   * app keeps its real URLs and reaches the mock server as the device's proxy.
   *
   * @example
   * makeTest({ api: { proxy: { hosts: ['api.example.com'] } } })
   */
  proxy?: {
    /** Hosts the routes answer for: a request no route matches fails the test. */
    hosts?: string[]
    /** Hosts decrypted and forwarded to the real server, so traces show their requests in full. */
    inspect?: string[]
  }
}

/**
 * Sets up the mock server for a test, before stateCheck() and reset(). Holds
 * the app's requests until an app is launched or the test body starts.
 */
async function setUpApi(device: Device, api: boolean | ApiOptions): Promise<void> {
  device[HOLD_REQUESTS](true)
  if (!api) return
  await device[ENABLE_API](typeof api === 'object' ? api.proxy : undefined)
  if (typeof api === 'object' && api.routes) await api.routes(device)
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
 * `afterSession`, `devices`, and `serials` are intentionally excluded - they are
 * per-file concerns that don't have a meaningful global default.
 */
export type GlobalTestOptions = Omit<
  MakeTestOptions,
  'scope' | 'reset' | 'skipResetIf' | 'beforeSession' | 'afterSession' | 'devices' | 'serials'
>

/** Module-level defaults merged with every `makeTest()` call. */
let _globalDefaults: GlobalTestOptions = {}

/**
 * Set project-wide defaults for all `makeTest()` and `test.makeTest()` calls.
 *
 * Call this in a Vitest `setupFiles` entry before any test files are run.
 * `scope` and `reset` are intentionally not configurable here - use
 * `test.makeTest()` in the individual test file instead.
 *
 * @example
 * // vitest.setup.ts
 * import { configureTest } from '@moblight/client'
 * configureTest({ retries: 2, traceMode: 'on-failure' })
 */
export function configureTest(opts: GlobalTestOptions): void {
  _globalDefaults = { ..._globalDefaults, ...opts }
}

// ── Internal helpers shared between single- and multi-device branches ────────

/**
 * Extract the flat `{ timeout, port }` options that `Device.connect` accepts
 * from a MoblightConfig. `portOverride` lets pool mode supply the per-device
 * forwarded port without mutating the shared config.
 */
function connectOptions(
  config: MoblightConfig | undefined,
  portOverride?: number
): { timeout?: number; port?: number } {
  return {
    ...(config?.daemon?.timeout !== undefined && { timeout: config.daemon.timeout }),
    ...(portOverride !== undefined
      ? { port: portOverride }
      : config?.daemon?.port !== undefined
        ? { port: config.daemon.port }
        : {}),
  }
}

type TraceState = {
  entries: TraceEntry[]
  pendingShots: PendingShot[]
  t0: number
  /** Client mono ns at trace start - lets the viewer convert any event's mono_ns to ms-since-t0. */
  t0MonoNs: number
  seq: number
  actionStep: number
  /** Diagnostic events captured during this trace; written as JSONL into the zip. */
  diagnostics: DiagnosticEvent[]
  /** Daemon→client mono offset captured from the diagnostics stream, if any. */
  daemonMonoOffsetAtStart: number | null
  /** Unsubscribe from the diagnostics bus (no-op when MOBLIGHT_DIAG is off). */
  detachDiagnostics: () => void
  /** Set by the test's first app launch - see systemListener. */
  launched: boolean
}

type TraceListenerOpts = {
  verbose: boolean
  screenshots: 'off' | 'on-failure' | 'on-action'
}

function newTraceState(): TraceState {
  return {
    entries: [],
    pendingShots: [],
    t0: Date.now(),
    t0MonoNs: Math.round(performance.now() * 1e6),
    seq: 0,
    actionStep: 0,
    diagnostics: [],
    daemonMonoOffsetAtStart: Diagnostics.daemonMonoOffsetNs,
    detachDiagnostics: () => {},
    launched: false,
  }
}

function pushNetworkEntry(state: TraceState, event: NetworkEvent): void {
  // Stamped when the request arrived, so it sits before the UI change it caused.
  state.entries.push({ ms: (event.at ?? Date.now() - event.durationMs) - state.t0, kind: 'network', ...event })
}

/** Attach the four trace listeners to a device and return the captured state plus a detach fn. */
function installTraceListeners(device: Device, opts: TraceListenerOpts): { state: TraceState; detach: () => void } {
  const state = newTraceState()

  if (Diagnostics.enabled) {
    state.detachDiagnostics = Diagnostics.on((event) => {
      state.diagnostics.push(event)
    })
  }

  const uiListener = opts.verbose
    ? (event: UIEvent) => {
        state.entries.push({
          ms: Date.now() - state.t0,
          seq: state.seq++,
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
        state.entries.push({
          ms: Date.now() - state.t0,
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
    state.entries.push({ ms: Date.now() - state.t0, kind: 'permission', permission: dialog.permission })
  }
  const actionListener = (event: ActionEvent) => {
    const step = state.actionStep++
    state.entries.push({ ms: Date.now() - state.t0, kind: 'action', ...event })
    if (opts.screenshots === 'on-action') {
      state.pendingShots.push({ step, ms: Date.now() - state.t0, promise: device[CAPTURE_SCREEN]().catch(() => null) })
    }
  }
  const navigationListener = (event: NavigationEvent) => {
    state.entries.push({ ms: Date.now() - state.t0, kind: 'navigation', ...event })
  }
  const systemListener = (event: SystemEvent) => {
    const ms = Date.now() - state.t0
    // The UI events before the test's first launch are the previous screen being
    // torn down - often another test's app - not part of this test.
    if (event.action === 'launch' && !state.launched) {
      state.launched = true
      const startedAt = ms - (event.durationMs ?? 0)
      state.entries = state.entries.filter((e) => e.kind !== 'ui' || e.ms >= startedAt)
    }
    state.entries.push({ ms, kind: 'system', ...event })
  }
  const requestListener = (event: NetworkEvent) => pushNetworkEntry(state, event)

  device.on('*', uiListener)
  device.on('permission', permissionListener)
  device.on('action', actionListener)
  device.on('navigation', navigationListener)
  device.on('system', systemListener)
  device.on('request', requestListener)

  return {
    state,
    detach: () => {
      device.off('*', uiListener)
      device.off('permission', permissionListener)
      device.off('action', actionListener)
      device.off('navigation', navigationListener)
      device.off('system', systemListener)
      device.off('request', requestListener)
      state.detachDiagnostics()
    },
  }
}

function shouldSaveTrace(traceMode: TraceMode, testState: string | undefined, retryCount: number): boolean {
  if (traceMode === 'on') return true
  if (traceMode === 'on-failure' && testState === 'fail') return true
  if (traceMode === 'on-retry' && retryCount >= 1) return true
  return false
}

/** Capture fail screenshot (when there is a device), prepend meta, resolve pending shots, write the zip. */
async function finalizeTrace(
  device: Device | undefined,
  state: TraceState,
  opts: {
    testName: string
    testState: string | undefined
    duration: number
    retryCount: number
    screenshots: 'off' | 'on-failure' | 'on-action'
    traceDir: string
    zipName: string
  }
): Promise<void> {
  if (device && opts.testState === 'fail' && opts.screenshots !== 'off') {
    const failMs = Date.now() - state.t0
    const failBuf = await device[CAPTURE_SCREEN]().catch(() => null)
    if (failBuf) state.pendingShots.push({ step: -1, ms: failMs, promise: Promise.resolve(failBuf) })
  }
  state.entries.unshift({
    ms: 0,
    kind: 'meta',
    test: opts.testName,
    status: opts.testState,
    duration: opts.duration,
    retries: opts.retryCount,
  } satisfies MetaEntry)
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

  // Diagnostics JSONL: header line with clock-sync metadata, then one event per
  // line. Daemon events keep their original mono_ns; the viewer applies
  // daemonMonoOffsetNs before drawing them on the shared timeline. Only
  // written when diagnostics were enabled for this test.
  if (Diagnostics.enabled && state.diagnostics.length > 0) {
    const header = JSON.stringify({
      meta: true,
      // Offset captured when the trace started (may be null if the daemon
      // stream hadn't anchored yet) - written as a stable record of what
      // was known at t0, in case the offset is updated later.
      daemonMonoOffsetAtStartNs: state.daemonMonoOffsetAtStart,
      // Current offset at finalize time - what the viewer should actually
      // use to align timelines.
      daemonMonoOffsetNs: Diagnostics.daemonMonoOffsetNs,
      // Wall-clock anchor so the viewer can map mono_ns back to absolute
      // time if it needs to correlate with screenshots (which are wall-stamped).
      traceStartedAtWallMs: state.t0,
      // Client-mono anchor - the viewer maps any event's mono_ns to
      // ms-since-t0 with:
      //   client_event_ms = (event.mono_ns - traceStartedAtClientMonoNs) / 1e6
      //   daemon_event_ms = (event.mono_ns + daemonMonoOffsetNs - traceStartedAtClientMonoNs) / 1e6
      traceStartedAtClientMonoNs: state.t0MonoNs,
    })
    const body = state.diagnostics.map((e) => JSON.stringify(e)).join('\n')
    zip.addFile('diagnostics.jsonl', Buffer.from(header + '\n' + body + '\n'))
  }

  zip.writeZip(join(opts.traceDir, `${opts.zipName}.zip`))
}

/**
 * Connect a single device, attach listeners, run the test body, then detach
 * + disconnect (and release back to the pool if claimed). Covers all four
 * paths the `device` fixture used to inline: { pool | direct } × { session | not }.
 *
 * Session cleanup is best-effort (process is tearing down anyway); non-session
 * cleanup surfaces errors so a botched disconnect doesn't pass silently.
 */
async function withSingleDevice(
  opts: {
    serial?: string
    config?: MoblightConfig
    listeners?: DeviceListeners
    sessionHooks?: {
      before?: (ctx: { device: Device }) => Promise<void>
      after?: (ctx: { device: Device }) => Promise<void>
    }
  },
  use: (device: Device) => Promise<void>
): Promise<void> {
  const poolPortEnv = process.env.MOBLIGHT_POOL_PORT
  const isSession = !!opts.sessionHooks

  let device: Device
  let releasePool: (() => Promise<void>) | undefined
  if (poolPortEnv) {
    const client = new PoolClient(parseInt(poolPortEnv, 10))
    const claimed = await client.claim().catch((err: Error) => {
      // Pool internals say nothing about the test that asked for a device.
      if (err.message === NO_DEVICES_ERROR) err.stack = err.message
      throw err
    })
    device = await Device.connect(claimed.serial, connectOptions(opts.config, claimed.port))
    releasePool = () => client.release(claimed.serial)
  } else {
    device = await Device.connect(opts.serial, connectOptions(opts.config))
  }

  if (opts.listeners) attachListeners(device, opts.listeners)
  if (isSession) await opts.sessionHooks!.before?.({ device })

  try {
    await use(device)
  } finally {
    if (opts.listeners) detachListeners(device, opts.listeners)
    if (isSession) await opts.sessionHooks!.after?.({ device }).catch(() => {})

    if (isSession) {
      await device.disconnect().catch(() => {})
      if (releasePool) await releasePool().catch(() => {})
    } else {
      await device.disconnect()
      if (releasePool) await releasePool()
    }
  }
}

/**
 * Multi-device version: claim a batch from the pool (or use static serials in
 * non-pool mode), connect all, attach listeners, run the test body, then
 * detach + disconnect + release. All cleanup is best-effort, matching the
 * legacy inline behavior.
 */
async function withDevicesMap(
  opts: {
    deviceNames: readonly string[]
    serialsOption: Record<string, string>
    config?: MoblightConfig
    listeners?: DeviceListeners
  },
  use: (devicesMap: Map<string, Device>) => Promise<void>
): Promise<void> {
  const poolPortEnv = process.env.MOBLIGHT_POOL_PORT
  if (!poolPortEnv && opts.deviceNames.length > 1) {
    throw new Error(
      '[moblight] Multi-device requires a running AllocationServer. ' +
        'Start it in globalSetup and set MOBLIGHT_POOL_PORT.'
    )
  }

  const devicesMap = new Map<string, Device>()
  let releasePool: (() => Promise<void>) | undefined

  if (poolPortEnv) {
    const client = new PoolClient(parseInt(poolPortEnv, 10))
    const poolStatus = await client.status()
    if (poolStatus.length < opts.deviceNames.length) {
      const err = new Error(
        `[moblight] Multi-device test needs ${opts.deviceNames.length} devices but the pool only has ` +
          `${poolStatus.length} registered. Add more devices to your setup.`
      )
      err.stack = err.message
      throw err
    }
    const claimed = await client.claimBatch(opts.deviceNames.length)
    for (let i = 0; i < opts.deviceNames.length; i++) {
      const c = claimed[i]!
      const d = await Device.connect(c.serial, connectOptions(opts.config, c.port))
      devicesMap.set(opts.deviceNames[i]!, d)
    }
    releasePool = async () => {
      for (const c of claimed) await client.release(c.serial).catch(() => {})
    }
  } else {
    for (const name of opts.deviceNames) {
      const d = await Device.connect(opts.serialsOption[name], connectOptions(opts.config))
      devicesMap.set(name, d)
    }
  }

  if (opts.listeners) {
    for (const d of devicesMap.values()) attachListeners(d, opts.listeners)
  }

  try {
    await use(devicesMap)
  } finally {
    if (opts.listeners) {
      for (const d of devicesMap.values()) detachListeners(d, opts.listeners)
    }
    for (const d of devicesMap.values()) await d.disconnect().catch(() => {})
    if (releasePool) await releasePool()
  }
}

/** Vitest hooks re-exported from every test object (single- and multi-device). */
const vitestHooks = { beforeAll, beforeEach, afterAll, afterEach, describe } as const

type TaskInfo = {
  name: string
  /** Vitest's `file > describe > test` name. */
  fullName?: string
  file?: { filepath?: string }
  result?: { state?: string; duration?: number }
}

type TraceOptions = {
  traceDir: string | false
  traceMode: TraceMode
  verbose: boolean
  screenshots: 'off' | 'on-failure' | 'on-action'
  retryState: { count: number }
}

/**
 * Per-test state shared by `device` and `request`, which don't depend on each
 * other: a test that only sends requests never connects a device.
 */
type TestRun = {
  /** The test's first device, once connected - test requests go into its trace. */
  device?: Device
  /** Test requests sent while no device is connected. */
  trace: TraceState
  /** Set when the test uses `request`: a test without a device then still gets a trace. */
  requested: boolean
}

function recordRequest(run: TestRun): (e: NetworkEvent) => void {
  return (e) => (run.device ? run.device[RECORD_REQUEST](e) : pushNetworkEntry(run.trace, e))
}

const NO_DEVICE_SKIP = 'needs a device (moblight run --no-device)'

/**
 * The `_needsDevice` fixture: `moblight run --no-device` skips the tests that
 * use a device instead of failing them. Resolved before the connection, so a
 * skipped test never asks the pool for one. The reason also goes into the
 * test's meta, which `moblight run` and the JSON report read; Vitest's console
 * reporter shows the skip note only with `--reporter verbose`.
 */
async function needsDevice(
  skip: (note?: string) => never,
  task: { meta: object },
  use: () => Promise<void>
): Promise<void> {
  if (process.env.MOBLIGHT_NO_DEVICE === '1') {
    Object.assign(task.meta, { skipReason: NO_DEVICE_SKIP })
    skip(NO_DEVICE_SKIP)
  }
  await use()
}

function tracing(opts: TraceOptions): opts is TraceOptions & { traceDir: string } {
  return !!opts.traceDir && opts.traceMode !== 'off'
}

/**
 * The `_run` fixture: runs for every test, device or not. Saves the trace of a
 * test that sent requests without connecting a device.
 */
async function runTest(task: TaskInfo, opts: TraceOptions, use: (run: TestRun) => Promise<void>): Promise<void> {
  const run: TestRun = { trace: newTraceState(), requested: false }
  await use(run)
  if (run.device || !run.requested || !tracing(opts)) return

  const testState = task.result?.state
  if (!shouldSaveTrace(opts.traceMode, testState, opts.retryState.count)) return
  const zipName = traceId(task, opts.retryState.count)
  mkdirSync(opts.traceDir, { recursive: true })
  await finalizeTrace(undefined, run.trace, {
    testName: task.name,
    testState,
    duration: Date.now() - run.trace.t0,
    retryCount: opts.retryState.count,
    screenshots: opts.screenshots,
    traceDir: opts.traceDir,
    zipName,
  })
  updateTraceIndex(opts.traceDir, {
    id: zipName,
    name: task.name,
    file: task.file?.filepath,
    status: testState,
    duration: task.result?.duration,
    retries: opts.retryState.count,
    savedAt: Date.now(),
  })
}

/**
 * Everything a test does around its devices, from the fixture that hands them
 * to the test: trace listeners, mock server, stateCheck() / reset(), then -
 * after the test - the trace (with its failure screenshot) and the undoing of
 * device-wide changes (dark mode, network, …), so nothing leaks into the next
 * test. The single-device fixture passes `Map([['', device]])` (empty-string
 * key → no `_<name>` suffix on the zip), the multi-device fixture one entry per
 * named device.
 */
async function runDeviceTest<A>(opts: {
  devicesByName: Map<string, Device>
  /** What stateCheck() / reset() receive: the device, or a record of the named devices. */
  guardArg: A
  guards: {
    stateCheck?: (arg: A) => Promise<void>
    reset?: (arg: A) => Promise<void>
    skipResetIf?: (arg: A) => Promise<boolean>
  }
  api: boolean | ApiOptions
  run: TestRun
  task: TaskInfo
  trace: TraceOptions
  use: () => Promise<void>
}): Promise<void> {
  const devices = [...opts.devicesByName.values()]
  for (const d of devices) setTestFilepath(d, opts.task.file?.filepath)

  // Requests a beforeEach hook sent before the test asked for its device.
  opts.run.device = devices[0]
  for (const e of opts.run.trace.entries) {
    if (e.kind === 'network') devices[0]![RECORD_REQUEST](e)
  }
  opts.run.trace.entries = []

  const installations = new Map<string, { state: TraceState; detach: () => void }>()
  if (tracing(opts.trace)) {
    for (const [key, device] of opts.devicesByName) {
      installations.set(
        key,
        installTraceListeners(device, { verbose: opts.trace.verbose, screenshots: opts.trace.screenshots })
      )
    }
  }

  let setupFailed = false
  let setupError: unknown
  try {
    for (const d of devices) await setUpApi(d, opts.api)
    await runGuards(opts.guardArg, opts.guards)
    for (const d of devices) d[HOLD_REQUESTS](false)
  } catch (err) {
    setupFailed = true
    setupError = err
  }

  try {
    if (!setupFailed) await opts.use()
    for (const { detach } of installations.values()) detach()

    const testState = setupFailed ? 'fail' : opts.task.result?.state
    const { traceDir, traceMode, retryState } = opts.trace
    if (traceDir && installations.size > 0 && shouldSaveTrace(traceMode, testState, retryState.count)) {
      const id = traceId(opts.task, retryState.count)
      mkdirSync(traceDir, { recursive: true })
      for (const [key, { state }] of installations) {
        const device = opts.devicesByName.get(key)!
        // One trace per device: the same test run on two devices must not overwrite the other's.
        const zipName = [id, key, slug(device.info.serial)].filter(Boolean).join('_')
        await finalizeTrace(device, state, {
          testName: opts.task.name,
          testState,
          duration: Date.now() - state.t0,
          retryCount: retryState.count,
          screenshots: opts.trace.screenshots,
          traceDir,
          zipName,
        })
        updateTraceIndex(traceDir, {
          id: zipName,
          name: opts.task.name,
          device: device.info.serial,
          file: opts.task.file?.filepath,
          status: testState,
          duration: opts.task.result?.duration,
          retries: retryState.count,
          savedAt: Date.now(),
        })
      }
    }
  } finally {
    // Never throws: a throwing teardown would skip the other fixtures' cleanup.
    for (const device of devices) {
      const warnings = await device[END_TEST]().catch((err: Error) => [err.message])
      for (const w of warnings)
        process.stderr.write(`[moblight] ${device.info.serial}: ${w}
`)
    }
  }
  if (setupFailed) throw setupError
}

/** Run stateCheck() and reset() with consistent error wrapping. `arg` is a Device or a Record<name, Device>. */
async function runGuards<A>(
  arg: A,
  opts: {
    stateCheck?: (arg: A) => Promise<void>
    reset?: (arg: A) => Promise<void>
    skipResetIf?: (arg: A) => Promise<boolean>
  }
): Promise<void> {
  if (opts.stateCheck) {
    try {
      await opts.stateCheck(arg)
    } catch (err) {
      const msg = `stateCheck() failed - previous test may have left bad state: ${(err as Error).message ?? err}`
      if (err instanceof Error) {
        err.message = msg
        throw err
      }
      throw new Error(msg)
    }
  }
  if (opts.reset) {
    const skip = opts.skipResetIf ? await opts.skipResetIf(arg) : false
    if (!skip) {
      try {
        await opts.reset(arg)
      } catch (err) {
        const msg = `reset() failed before test - ${(err as Error).message ?? err}`
        if (err instanceof Error) {
          err.message = msg
          throw err
        }
        throw new Error(msg)
      }
    }
  }
}

function streamFailure(devices: Device[]): string | null {
  for (const d of devices) {
    if (d.streamFailure) return d.streamFailure
  }
  return null
}

/** Wrap a test body so it retries on transient errors. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function makeRetryBody<F extends (this: unknown, ...args: any[]) => Promise<void>>(
  fn: F,
  opts: {
    retries: number
    shouldRetry: (err: unknown) => boolean
    retryState: { count: number }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    getDevices: (args: Parameters<F>) => { devices: Device[]; resetArg: any }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    reset?: (arg: any) => Promise<void>
  }
): F {
  const wrapped = async function (this: unknown, ...args: Parameters<F>) {
    const { devices, resetArg } = opts.getDevices(args)
    for (let attempt = 0; ; attempt++) {
      const failure = streamFailure(devices)
      if (failure) throw new Error(failure)
      opts.retryState.count = attempt
      try {
        await fn.apply(this, args)
        // A request the mock server had no route for fails the test.
        for (const device of devices) device[CHECK_REQUESTS]()
        return
      } catch (err) {
        const failureAfter = streamFailure(devices)
        if (failureAfter) {
          process.stderr.write(`${failureAfter}\n`)
          throw err
        }
        if (attempt >= opts.retries || !opts.shouldRetry(err)) throw err
        const noReset =
          opts.reset || devices.length === 0
            ? ''
            : ' (no reset() configured - it starts from the screen this attempt left)'
        process.stderr.write(`[moblight] retry ${attempt + 1}/${opts.retries}${noReset} - ${(err as Error).message}\n`)
        // A test that never used a device has nothing to reset.
        if (opts.reset && devices.length > 0) {
          try {
            await opts.reset(resetArg)
          } catch (e) {
            throw new Error(`reset() failed during retry ${attempt + 1}: ${(e as Error).message}`)
          }
        }
      }
    }
  }
  // Vitest reads the fixtures a test uses from its source (`({ device }) => …`), so show it the original.
  Object.defineProperty(wrapped, 'toString', { value: () => fn.toString() })
  return wrapped as F
}

/**
 * Wrap the Vitest test object with `helpers` access on property reads and a
 * wrapper (retries, end-of-test checks) around direct calls and named variants
 * (`.only`, `.skip`, …). `.extend` and `.each` are passed through unchanged.
 */
function withRetryProxy<T extends object>(
  t: T,
  helpers: Record<string, unknown>,
  retries: number,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  wrap: (fn: any) => any
): T {
  return new Proxy(t, {
    apply(target, thisArg, [name, fn, opts]) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return Reflect.apply(target as any, thisArg, [name, typeof fn === 'function' ? wrap(fn) : fn, opts])
    },
    get(target, prop: string) {
      if (prop in helpers) return helpers[prop]
      const val = Reflect.get(target, prop)
      if (typeof val !== 'function' || prop === 'extend' || prop === 'each') return val
      return new Proxy(val, {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        apply(subTarget, subThis, args: any[]) {
          if (typeof args[1] === 'function') args[1] = wrap(args[1])
          return Reflect.apply(subTarget, subThis, args)
        },
      })
    },
  }) as T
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
 * import { test, expect } from '@moblight/client/fixtures'
 *
 * test('login', async ({ device }) => {
 *   await device.getById('btn_login').tap()
 *   await expect(device.getByText('Home')).toBeVisible()
 * })
 *
 * // Per-test isolation (fresh device per test):
 * export const test = makeTest()
 *
 * // Shared device across the suite (faster - one connect/disconnect per file):
 * export const test = makeTest({ scope: 'file' })
 *
 * // Full detail for debugging - every node field, server timestamp, sequence:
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
  const envVerbose =
    process.env.MOBLIGHT_VERBOSE === 'true' ? true : process.env.MOBLIGHT_VERBOSE === 'false' ? false : undefined

  const merged = { ..._globalDefaults, ...options }

  if (Array.isArray(merged.devices) && merged.devices.length >= 2) {
    const deviceNames = merged.devices as readonly string[]
    const {
      serials: serialsOption = {} as Record<string, string>,
      config = {},
      traceDir = envTraceDir ?? 'results/traces',
      traceMode = envTraceMode ?? 'on-failure',
      verbose = envVerbose ?? false,
      screenshots = envScreenshots ?? 'on-failure',
      listeners,
      reset,
      skipResetIf,
      stateCheck,
      retries = envRetries ?? 0,
      retryOn,
      api = false,
    } = merged
    const retryState = { count: 0 }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const fixtureSpec: Record<string, any> = {}

    const traceOptions: TraceOptions = { traceDir, traceMode, verbose, screenshots, retryState }

    fixtureSpec['_run'] = [
      async ({ task }: { task: TaskInfo }, use: (run: TestRun) => Promise<void>) => runTest(task, traceOptions, use),
      { auto: true },
    ]

    fixtureSpec['_needsDevice'] = [
      async ({ skip, task }: { skip: (note?: string) => never; task: { meta: object } }, use: () => Promise<void>) =>
        needsDevice(skip, task, use),
      { scope: 'test' },
    ]

    // Claims all named devices when the test uses any of them.
    fixtureSpec['_devicesMap'] = [
      async (
        { _needsDevice, _run, task }: { _needsDevice: void; _run: TestRun; task: TaskInfo },
        use: (m: Map<string, Device>) => Promise<void>
      ) =>
        withDevicesMap({ deviceNames, serialsOption, config, listeners }, (devicesMap) =>
          runDeviceTest({
            devicesByName: devicesMap,
            guardArg: Object.fromEntries(devicesMap) as Record<string, Device>,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            guards: { stateCheck, reset, skipResetIf } as any,
            api,
            run: _run,
            task,
            trace: traceOptions,
            use: () => use(devicesMap),
          })
        ),
      { scope: 'test' },
    ]

    // Recorded in the first device's trace when the test uses one.
    fixtureSpec['request'] = [
      async ({ _run }: { _run: TestRun }, use: (r: RequestClient) => Promise<void>) => {
        _run.requested = true
        await use(new RequestClient(requestConfigFromEnv(), recordRequest(_run)))
      },
      { scope: 'test' },
    ]

    for (const name of deviceNames) {
      fixtureSpec[name] = [
        async ({ _devicesMap }: { _devicesMap: Map<string, Device> }, use: (d: Device) => Promise<void>) => {
          await use(_devicesMap.get(name)!)
        },
        { scope: 'test' },
      ]
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const mt = base.extend<MultiDeviceFixtures<readonly string[]>>(fixtureSpec as any)

    const multiHelpers = {
      makeTest: (overrides: MakeTestOptions = {}) =>
        makeTest({
          devices: merged.devices,
          serials: serialsOption,
          config,
          traceDir,
          traceMode,
          verbose,
          screenshots,
          listeners,
          reset,
          skipResetIf,
          stateCheck,
          retries,
          retryOn,
          api,
          ...overrides,
        } as MultiDeviceMakeTestOptions<typeof deviceNames>),
      // Session scope isn't supported with multi-device; these are no-ops so
      // shared user code that calls them on a multi-device test object doesn't
      // crash, but they don't actually wire anything.
      beforeSession: (_fn: (ctx: { device: Device }) => Promise<void>) => {},
      afterSession: (_fn: (ctx: { device: Device }) => Promise<void>) => {},
      ...vitestHooks,
    } as const

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const wrapMulti = (fn: (...args: any[]) => Promise<void>) =>
      makeRetryBody(fn, {
        retries,
        shouldRetry: retryOn ?? defaultShouldRetry,
        retryState,
        getDevices: (args) => {
          const { _devicesMap } = args[0] as { _devicesMap?: Map<string, Device> }
          if (!_devicesMap) return { devices: [], resetArg: undefined }
          return { devices: [..._devicesMap.values()], resetArg: Object.fromEntries(_devicesMap) }
        },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        reset: reset as any,
      })

    return withRetryProxy(mt, multiHelpers, retries, wrapMulti) as MultiDeviceTest<readonly string[]>
  }

  const {
    serial,
    scope = 'test',
    config = {},
    traceDir = envTraceDir ?? 'results/traces',
    traceMode = envTraceMode ?? 'on-failure',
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
    api = false,
  } = merged

  const sessionHooks = { before: beforeSession, after: afterSession }
  const retryState = { count: 0 }

  const traceOptions: TraceOptions = { traceDir, traceMode, verbose, screenshots, retryState }

  const t = base.extend<DeviceFixtures>({
    _connection: [
      async ({}, use) =>
        // Session scope: pass session hooks so they fire once per worker (Vitest
        // calls teardown only after all files complete on `scope: 'worker'`).
        // Other scopes get no hooks → withSingleDevice skips them.
        withSingleDevice({ serial, config, listeners, ...(scope === 'session' && { sessionHooks }) }, use),
      { scope: scope === 'session' ? 'worker' : scope },
    ],

    _run: [async ({ task }, use) => runTest(task as TaskInfo, traceOptions, use), { auto: true }],

    _needsDevice: async ({ skip, task }, use) => needsDevice(skip, task, use),

    // Test-scoped whatever the connection's scope: each test that uses it gets its own trace and reset().
    // `_needsDevice` first: Vitest resolves dependencies in the order they are listed.
    device: async ({ _needsDevice, _connection, _run, task }, use) =>
      runDeviceTest({
        devicesByName: new Map([['', _connection]]),
        guardArg: _connection,
        guards: { stateCheck, reset, skipResetIf },
        api,
        run: _run,
        task: task as TaskInfo,
        trace: traceOptions,
        use: () => use(_connection),
      }),

    request: async ({ _run }, use) => {
      _run.requested = true
      await use(new RequestClient(requestConfigFromEnv(), recordRequest(_run)))
    },
  })

  const helpers = {
    makeTest: (overrides: MakeTestOptions = {}) =>
      makeTest({
        serial,
        scope,
        config,
        traceDir,
        traceMode,
        verbose,
        screenshots,
        listeners,
        reset,
        skipResetIf,
        stateCheck,
        retries,
        retryOn,
        beforeSession,
        afterSession,
        api,
        ...overrides,
      }),
    beforeSession: (fn: (ctx: { device: Device }) => Promise<void>) => {
      sessionHooks.before = fn
    },
    afterSession: (fn: (ctx: { device: Device }) => Promise<void>) => {
      sessionHooks.after = fn
    },
    ...vitestHooks,
  } as const

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const wrapSingle = (fn: (...args: any[]) => Promise<void>) =>
    makeRetryBody(fn, {
      retries,
      shouldRetry: retryOn ?? defaultShouldRetry,
      retryState,
      getDevices: (args) => {
        const { device } = args[0] as { device?: Device }
        return { devices: device ? [device] : [], resetArg: device }
      },
      reset,
    })

  return withRetryProxy(t, helpers, retries, wrapSingle) as MoblightTest
}

/** Pre-built test with default settings (per-test device, first available serial). */
export const test = makeTest()
export { expect } from './expect.js'
