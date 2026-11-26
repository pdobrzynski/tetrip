import type { AdbTunnel } from '../transport/AdbTunnel.js'
import { EmulatorConsole, consolePortOf } from '../transport/EmulatorConsole.js'
import type { GrpcClient } from '../transport/GrpcClient.js'
import type { ConfigurationQuery } from '../generated/device.js'
import type { TreeCache } from '../state/TreeCache.js'
import type { Waiter } from '../state/Waiter.js'
import type { DeviceInfo } from '../platform/DeviceInfo.js'
import type { RestoreRegistry } from '../platform/Restore.js'
import { Feature, unavailableReason } from '../platform/Capabilities.js'
import { unsupported } from '../platform/UnsupportedError.js'
import { envNumber } from '../utils/env.js'
import { userError } from '../utils/userError.js'

export const DEFAULT_TIMEOUT = envNumber('TETRIP_ACTION_TIMEOUT', 5000)

/** How often a wait on device state (screen on/off, network, calls) re-checks it. */
const SHELL_POLL_MS = 100

/** What every feature module of a `Device` works with. */
export interface DeviceContext {
  readonly grpc: GrpcClient
  readonly tunnel: AdbTunnel
  readonly treeCache: TreeCache
  readonly waiter: Waiter
  readonly restore: RestoreRegistry
  readonly info: DeviceInfo
  /** Records a device-level operation in the trace. */
  emitSystem(action: string, detail?: string, startedAt?: number): void
}

export function supports(info: DeviceInfo, feature: Feature): boolean {
  return unavailableReason(feature, info) === null
}

/** Throws a readable UnsupportedError when `feature` is unavailable. */
export function requireFeature(
  ctx: DeviceContext,
  feature: Feature,
  method: string,
  needs: string,
  stack: string
): void {
  const reason = unavailableReason(feature, ctx.info)
  if (!reason) return
  throw unsupported(
    `${method} needs ${needs}.\n  ${reason}.\n  Run this test elsewhere, or skip it:  if (!device.supports('${feature}')) skip()`,
    stack
  )
}

export function emulatorConsole(ctx: DeviceContext): EmulatorConsole {
  return new EmulatorConsole(consolePortOf(ctx.info.serial)!)
}

/** Resolves once the device configuration matches `query`: the daemon receives it as every app does. */
export async function awaitConfiguration(
  ctx: DeviceContext,
  query: Omit<ConfigurationQuery, 'timeout_ms'>,
  timeout: number,
  message: string,
  stack: string
): Promise<void> {
  if (!(await ctx.grpc.awaitConfiguration({ ...query, timeout_ms: timeout })).success) throw userError(message, stack)
}

/**
 * Re-runs a fixed shell script until `done(output)`, at most `timeout` ms. The
 * error `message` can be built from the last output, to say what was seen.
 */
export async function pollShell(
  ctx: DeviceContext,
  script: string,
  done: (output: string) => boolean,
  timeout: number,
  message: string | ((lastOutput: string) => string),
  stack: string
): Promise<void> {
  const until = Date.now() + timeout
  for (;;) {
    // The scripts end in `grep`, which exits 1 when nothing matches yet - that means "not yet", not an error.
    const output = await ctx.tunnel.shellScript(`${script}; true`)
    if (done(output)) return
    if (Date.now() >= until) throw userError(typeof message === 'string' ? message : message(output), stack)
    await new Promise((r) => setTimeout(r, SHELL_POLL_MS))
  }
}

/** Undo step that puts a setting back to `value`, or deletes it when it was unset. */
export function restoreSetting(namespace: 'system' | 'global' | 'secure', name: string, value: string | null) {
  return {
    shell: value === null ? ['settings', 'delete', namespace, name] : ['settings', 'put', namespace, name, value],
  }
}
