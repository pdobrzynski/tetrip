export type TraceMode = 'off' | 'on' | 'retain-on-failure' | 'on-first-retry'

export interface MoblightConfig {
  /** Connected devices to target. If omitted, uses the first detected device. */
  devices?: Array<{ serial: string; name?: string }>

  daemon?: {
    /** Absolute or project-relative path to a custom daemon APK.
     *  Defaults to the APK bundled with the moblight CLI package. */
    apkPath?: string
    /** gRPC port forwarded via ADB. Default: 7777 */
    port?: number
    /** How long (ms) to wait for the daemon to accept connections. Default: 15000 */
    timeout?: number
  }

  /** Test runner to use with `moblight run`. Default: 'vitest' */
  runner?: 'vitest' | 'jest'

  /** Glob patterns for test files. */
  testMatch?: string[]

  /** Report format(s) to generate after a run. */
  reporter?: ReporterType | ReporterType[]

  /** Directory for generated reports and screenshots. Default: './moblight-report' */
  outputDir?: string

  screenshots?: {
    /** When to capture screenshots. Default: 'failure' */
    on?: 'always' | 'never' | 'failure'
    /** Directory for screenshots (relative to outputDir). Default: 'screenshots' */
    dir?: string
  }

  trace?: {
    /**
     * When to save a trace. Applies to all `makeTest()` calls that don't
     * set `traceMode` explicitly.
     * @default 'on'
     */
    mode?: TraceMode
    /**
     * When to capture screenshots.
     *
     * - `'off'`        — no screenshots at all, including no failure screenshot
     * - `'on-failure'` — capture one screenshot at test end when the test fails;
     *                    zero overhead on passing tests (default)
     * - `'on-action'`  — capture after every action + on failure; highest detail,
     *                    highest overhead
     *
     * @default 'on-failure'
     */
    screenshots?: 'off' | 'on-failure' | 'on-action'
    /**
     * Output directory for trace files.
     * @default 'traces'
     */
    outputDir?: string
  }

  visualTesting?: {
    /** Directory for reference PNGs. Default: 'visual-snapshots' */
    snapshotDir?: string
    /** pixelmatch per-pixel threshold (0–1). Default: 0.1 */
    threshold?: number
  }
}

type ReporterType = 'html' | 'json' | 'junit'

/**
 * Define a typed moblight configuration. Use this in `moblight.config.ts`
 * at the root of your project.
 *
 * @example
 * ```ts
 * // moblight.config.ts
 * import { defineConfig } from '@moblight/client'
 *
 * export default defineConfig({
 *   devices: [{ serial: 'emulator-5554', name: 'Pixel 8 API 35' }],
 *   runner: 'vitest',
 *   reporter: ['html', 'json'],
 * })
 * ```
 */
export function defineConfig(config: MoblightConfig): MoblightConfig {
  return config
}
