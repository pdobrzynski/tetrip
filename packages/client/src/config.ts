import type { RequestConfig } from './api/RequestClient.js'

export type TraceMode = 'off' | 'on' | 'on-failure' | 'on-retry'

/** Whether the soft keyboard may show during tests. See {@link TetripConfig.keyboard}. */
export type KeyboardSetting = 'hidden' | 'shown'

export interface TetripConfig {
  /** Devices to run on. If omitted, `tetrip run` uses every device listed by `adb devices`, in parallel. */
  devices?: Array<{ serial: string; name?: string }>

  /**
   * Package name of the app under test. Its network requests are the ones
   * `tetrip serve` shows first and traces do not mark as another app's, and
   * its crashes fail the test even before a test launches it.
   * `TETRIP_APP` overrides it.
   * @example 'com.example.app'
   */
  app?: string

  daemon?: {
    /** Absolute or project-relative path to a custom daemon APK.
     *  Defaults to the APK bundled with the tetrip CLI package. */
    apkPath?: string
    /**
     * Local TCP port baseline for the ADB forward. With multiple devices,
     * sequential ports starting here are used (port, port+1, port+2, ...).
     * Default: 7777.
     */
    port?: number
    /** How long (ms) to wait for the daemon to accept connections. Default: 15000 */
    timeout?: number
  }

  /**
   * Device animations during `tetrip run`. `false` sets the window, transition
   * and animator scales to 0 on every device for the run and restores them after:
   * faster, steadier tests of the app's own features. Keep `true` to test the app
   * as users see it - taps then wait for screens to settle.
   * @default true
   */
  animations?: boolean

  /**
   * The soft keyboard during tests. `'hidden'` keeps it from showing: text still
   * reaches fields, but nothing slides in and moves the screen under the next
   * tap. `'shown'` lets it show as it does for users - for testing how screens
   * make room for it. A test can switch with `device.setKeyboard()`.
   *
   * tetrip hides it with an accessibility service in the daemon. The service is
   * on while the daemon runs, but hides the keyboard only while a test session
   * runs; `tetrip disconnect` turns it off. Other accessibility services on the
   * device (TalkBack, …) keep running during tests either way.
   * @default 'hidden'
   */
  keyboard?: KeyboardSetting

  /** Number of retry attempts on transient errors. Applied to all makeTest() calls. @default 0 */
  retries?: number

  defaultTimeout?: {
    /** Auto-wait timeout for locator actions and device.waitFor/idle. @default 5000 */
    actionTimeout?: number
    /** Retry timeout for expect assertions (toBeVisible etc.). @default 5000 */
    expectTimeout?: number
    /** Timeout for screenshot capture in toHaveView. @default 5000 */
    visualTimeout?: number
  }

  /** Default per-test timeout in ms. @default 5000 */
  timeout?: number

  /** Default timeout in ms for beforeAll/afterAll hooks. @default 10000 */
  hookTimeout?: number

  /** Stop the run after this many test failures. Omit to run all tests regardless. */
  bail?: number

  /** Tests taking longer than this (ms) are reported as slow. @default 300 */
  slowTestThreshold?: number

  /**
   * Glob patterns for test files, relative to the project root. Files given to
   * `tetrip run` on the command line narrow this set further.
   * @default Vitest's include (`**\/*.{test,spec}.?(c|m)[jt]s?(x)`)
   * @example ['tests/**\/*.test.ts']
   */
  testMatch?: string[]

  /** Report format(s) to generate after a run. */
  reporter?: ReporterType | ReporterType[]

  /** Directory for generated reports and screenshots. Default: './results' */
  outputDir?: string

  trace?: {
    /**
     * When to save a trace. Applies to all `makeTest()` calls that don't
     * set `traceMode` explicitly.
     *
     * - `'off'`        - never save a trace
     * - `'on'`         - save every test's trace
     * - `'on-failure'` - save only failing tests' traces
     * - `'on-retry'`   - save the trace of each retry attempt
     *
     * @default 'on-failure'
     */
    mode?: TraceMode
    /**
     * When to capture screenshots.
     *
     * - `'off'`        - no screenshots at all, including no failure screenshot
     * - `'on-failure'` - capture one screenshot at test end when the test fails;
     *                    zero overhead on passing tests (default)
     * - `'on-action'`  - capture after every action + on failure; highest detail,
     *                    highest overhead
     *
     * @default 'on-failure'
     */
    screenshots?: 'off' | 'on-failure' | 'on-action'
    /**
     * Output directory for trace files.
     * @default '{outputDir}/traces'
     */
    outputDir?: string
    /**
     * Include all 13 AccessibilityNode fields + daemon timestamp + sequence in every
     * UI event entry. Useful for debugging; generates larger trace files.
     * @default false
     */
    verbose?: boolean
  }

  /**
   * Mock server for the app's API calls (`device.route()`). The app reaches it
   * at `http://localhost:<devicePort>`, passed as the `<extra>` launch extra -
   * or, with `proxy`, keeps its real URLs and reaches it as the device's proxy.
   */
  api?: {
    /** @default 8765 */
    devicePort?: number
    /** Name of the launch extra carrying the base URL. @default 'baseUrl' */
    extra?: string
    /**
     * Proxy mode: no code change in the app. During each test the device's
     * HTTP proxy points at the mock server, which answers for `hosts` (and the
     * hosts routes name), decrypting their HTTPS with tetrip's CA - the
     * app's debug build trusts it through its network security config
     * (`tetrip ca` prints the file and the entry). Other hosts reach the
     * real internet.
     *
     * @example
     * proxy: { hosts: ['api.example.com'], inspect: ['analytics.example.com'] }
     */
    proxy?: {
      /** Hosts the routes answer for: a request no route matches fails the test. `*.example.com` for subdomains. */
      hosts?: string[]
      /** Hosts decrypted and forwarded to the real server, so traces show their requests in full. */
      inspect?: string[]
    }
    /**
     * Defaults for the requests tests send themselves (the `request` fixture).
     * These go straight to `baseUrl`, never through the mock server.
     *
     * @example
     * request: { baseUrl: process.env.API_URL ?? 'https://staging.example.com', headers: { 'x-client': 'tests' } }
     */
    request?: RequestConfig
  }

  /** Real push messages (`device.sendPush()`). */
  push?: {
    fcm?: {
      /**
       * Path to the Firebase service account key (JSON), relative to the
       * project root. A secret: keep it out of the repository. The
       * `TETRIP_FCM_SERVICE_ACCOUNT` environment variable overrides it.
       * @example process.env.FCM_KEY_FILE
       */
      serviceAccount?: string
    }
  }

  visualTesting?: {
    /** Directory for reference PNGs. Default: auto-computed as `{testFileDir}/{testFile}-visual` next to each test file. */
    snapshotDir?: string
    /** pixelmatch per-pixel threshold (0-1). Default: 0.1 */
    threshold?: number
  }
}

type ReporterType = 'html' | 'json' | 'junit'

/**
 * Define a typed tetrip configuration. Use this in `tetrip.config.ts`
 * at the root of your project.
 *
 * @example
 * ```ts
 * // tetrip.config.ts
 * import { defineConfig } from '@tetrip/client'
 *
 * export default defineConfig({
 *   devices: [{ serial: 'emulator-5554', name: 'Pixel 8 API 35' }],
 *   reporter: ['html', 'json'],
 * })
 * ```
 */
export function defineConfig(config: TetripConfig): TetripConfig {
  return config
}
