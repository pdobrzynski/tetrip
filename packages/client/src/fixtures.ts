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
  beforeAll: typeof beforeAll
  beforeEach: typeof beforeEach
  afterAll: typeof afterAll
  afterEach: typeof afterEach
  describe: typeof describe
}

/** The full test API: device fixture + vitest hooks + `makeTest` factory. */
export type MoblightTest = TestAPI<DeviceFixtures> & MoblightExtras

export type MakeTestOptions = {
  /** Device serial to connect to. Omit to use the first detected device. */
  serial?: string
  /** Vitest fixture scope. 'test' (default) = one device per test. 'file' = shared. */
  scope?: 'test' | 'file'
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
  /** Called before every test (and every retry) with the connected device. */
  reset?: (device: Device) => Promise<void>
  /** Number of retry attempts on transient errors. @default 0 */
  retries?: number
  /** Override which errors trigger a retry. */
  retryOn?: (err: unknown) => boolean
}

/**
 * Options that can be set globally. `scope` and `reset` are intentionally
 * excluded — they are per-file concerns that don't have a meaningful global
 * default.
 */
export type GlobalTestOptions = Omit<MakeTestOptions, 'scope' | 'reset'>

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
export function makeTest(options: MakeTestOptions = {}): MoblightTest {
  // Priority: explicit options > _globalDefaults > env vars > built-in defaults.
  const envTraceMode = process.env.MOBLIGHT_TRACE_MODE as TraceMode | undefined
  const envScreenshots = process.env.MOBLIGHT_SCREENSHOTS as 'off' | 'on-failure' | 'on-action' | undefined
  const envTraceDir = process.env.MOBLIGHT_TRACE_DIR

  const merged = { ..._globalDefaults, ...options }
  const {
    serial,
    scope = 'test',
    config = {},
    traceDir = envTraceDir ?? 'results/traces',
    traceMode = envTraceMode ?? 'on',
    verbose = false,
    screenshots = envScreenshots ?? 'on-failure',
    reset,
    retries = 0,
    retryOn,
  } = merged

  // Shared retry counter — updated by makeRetryBody so _trace can read it.
  const retryState = { count: 0 }

  const t = base.extend<DeviceFixtures>({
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
        device.testFilepath = task.file?.filepath
        if (!traceDir || traceMode === 'off') {
          await use()
          return
        }

        const entries: TraceEntry[] = []
        const t0 = Date.now()
        let seq = 0
        let actionStep = 0

        // Screenshot capture: { step, ms, promise } collected during test, awaited on save.
        type PendingShot = { step: number; ms: number; promise: Promise<Buffer | null> }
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
        if (reset) {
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
        await use()
      },
      { auto: true },
    ],
  })

  // ── Helpers attached to every test object ──────────────────────────────────
  // These are exposed on the proxy so that `import { test } from '...'` is the
  // only import users need.
  const helpers = {
    makeTest,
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
