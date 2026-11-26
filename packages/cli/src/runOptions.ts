import * as path from 'path'
import type { TetripConfig } from '@tetrip/client'

export type PoolEntry = { serial: string; name?: string }

/**
 * The devices `tetrip run` uses: none with --no-device, the `-s` serials,
 * tetrip.config's `devices`, or - with none of those - whatever adb detects.
 */
export function selectDevices(
  opts: { serial?: string; device: boolean },
  config: TetripConfig
): { devices: PoolEntry[] } | { detect: true } | { error: string } {
  if (!opts.device) {
    if (opts.serial) return { error: '--no-device and -s cannot be used together.' }
    return { devices: [] }
  }
  if (opts.serial) {
    const devices = opts.serial
      .split(',')
      .map((s) => ({ serial: s.trim() }))
      .filter((d) => d.serial)
    if (devices.length === 0) return { error: '-s needs at least one serial. To run without devices, use --no-device.' }
    return { devices }
  }
  if (config.devices?.length) return { devices: config.devices }
  return { detect: true }
}

/** Reporters that only write files; without a console reporter among them, `default` is added. */
const FILE_REPORTERS = ['html', 'json', 'junit', 'blob']

export function buildReporters(reporter: string | string[] | undefined): string[] {
  const names = Array.isArray(reporter) ? reporter : reporter ? [reporter] : []
  return names.some((r) => !FILE_REPORTERS.includes(r)) ? names : ['default', ...names]
}

export function buildOutputFile(reporters: string[], config: TetripConfig): Record<string, string> | undefined {
  const outDir = config.outputDir ?? './results'
  const files: Record<string, string> = {}
  if (reporters.includes('json')) files.json = path.join(outDir, 'results.json')
  if (reporters.includes('junit')) files.junit = path.join(outDir, 'results.xml')
  if (reporters.includes('html')) files.html = path.join(outDir, 'index.html')
  return Object.keys(files).length > 0 ? files : undefined
}

/**
 * The environment variables that hand tetrip.config to the test workers.
 * `TETRIP_APP` and `TETRIP_FCM_SERVICE_ACCOUNT` already in `env` win over the config.
 */
export function configEnv(config: TetripConfig, env: NodeJS.ProcessEnv): Record<string, string> {
  const vars: Record<string, string> = {}
  const outDir = config.outputDir ?? './results'
  if (config.trace?.mode) vars.TETRIP_TRACE_MODE = config.trace.mode
  if (config.trace?.screenshots) vars.TETRIP_SCREENSHOTS = config.trace.screenshots
  vars.TETRIP_TRACE_DIR = config.trace?.outputDir ?? path.join(outDir, 'traces')
  if (config.trace?.verbose != null) vars.TETRIP_VERBOSE = String(config.trace.verbose)
  if (config.retries != null) vars.TETRIP_RETRIES = String(config.retries)
  if (config.api?.devicePort != null) vars.TETRIP_API_PORT = String(config.api.devicePort)
  if (config.api?.extra) vars.TETRIP_API_EXTRA = config.api.extra
  if (config.api?.proxy) vars.TETRIP_API_PROXY = JSON.stringify(config.api.proxy)
  if (config.api?.request) vars.TETRIP_API_REQUEST = JSON.stringify(config.api.request)
  if (config.app && !env.TETRIP_APP) vars.TETRIP_APP = config.app
  if (config.keyboard) vars.TETRIP_KEYBOARD = config.keyboard
  if (config.push?.fcm?.serviceAccount && !env.TETRIP_FCM_SERVICE_ACCOUNT)
    vars.TETRIP_FCM_SERVICE_ACCOUNT = path.resolve(config.push.fcm.serviceAccount)
  if (config.defaultTimeout?.actionTimeout != null)
    vars.TETRIP_ACTION_TIMEOUT = String(config.defaultTimeout.actionTimeout)
  if (config.defaultTimeout?.expectTimeout != null)
    vars.TETRIP_EXPECT_TIMEOUT = String(config.defaultTimeout.expectTimeout)
  if (config.defaultTimeout?.visualTimeout != null)
    vars.TETRIP_VISUAL_TIMEOUT = String(config.defaultTimeout.visualTimeout)
  if (config.visualTesting?.snapshotDir) vars.TETRIP_SNAPSHOT_DIR = config.visualTesting.snapshotDir
  if (config.visualTesting?.threshold != null) vars.TETRIP_VISUAL_THRESHOLD = String(config.visualTesting.threshold)
  return vars
}
