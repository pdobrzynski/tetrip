import { createRequire } from 'module'
import * as grpc from '@grpc/grpc-js'
import { GrpcClient } from './GrpcClient.js'
import { tokenFor } from './token.js'

/** Protocol this client speaks. Bump together with the daemon's Protocol.VERSION. */
export const PROTOCOL_VERSION = 4

const { version: CLIENT_VERSION } = createRequire(import.meta.url)('../../package.json') as { version: string }

export interface DaemonInfo {
  protocol: number
  version: string
  sdkInt: number
  capabilities: string[]
}

const REINSTALL = 'Reinstall it with `npx moblight install`, then `npx moblight connect`.'

/**
 * Asks the daemon what it speaks and fails with an actionable message when it
 * does not match this client, instead of letting a stale APK surface later as
 * UNIMPLEMENTED errors or silently different behaviour.
 */
export async function handshake(client: GrpcClient): Promise<DaemonInfo> {
  let res
  try {
    res = await client.hello({ protocol: PROTOCOL_VERSION, client_version: CLIENT_VERSION })
  } catch (err) {
    if ((err as { code?: number }).code === grpc.status.UNAUTHENTICATED) {
      throw new Error(
        '[moblight] The daemon rejected this session: it was started by another `moblight connect`, or without one. ' +
          'Run `npx moblight connect` again on this machine.'
      )
    }
    if ((err as { code?: number }).code === grpc.status.UNIMPLEMENTED) {
      throw new Error(
        `[moblight] The daemon on the device predates @moblight/client ${CLIENT_VERSION} (protocol ${PROTOCOL_VERSION}). ${REINSTALL}`
      )
    }
    throw err
  }
  if (res.protocol < PROTOCOL_VERSION) {
    throw new Error(
      `[moblight] The daemon on the device (${res.version || 'unknown version'}, protocol ${res.protocol}) is older than ` +
        `@moblight/client ${CLIENT_VERSION} (protocol ${PROTOCOL_VERSION}). ${REINSTALL}`
    )
  }
  if (res.protocol > PROTOCOL_VERSION) {
    throw new Error(
      `[moblight] The daemon on the device (${res.version || 'unknown version'}, protocol ${res.protocol}) is newer than ` +
        `@moblight/client ${CLIENT_VERSION} (protocol ${PROTOCOL_VERSION}). Update @moblight/client and moblight to the same version.`
    )
  }
  if (!res.healthy) {
    throw new Error(
      '[moblight] The daemon is running but has lost its connection to the device UI (UiAutomation). ' +
        'Restart it with `npx moblight connect`.'
    )
  }
  return { protocol: res.protocol, version: res.version, sdkInt: res.sdk_int, capabilities: res.capabilities }
}

/** Connects to the daemon on `serial`, forwarded to `localhost:port`, and runs the handshake. Used by `moblight run`. */
export async function checkDaemonAt(port: number, timeoutMs: number, serial?: string): Promise<DaemonInfo> {
  const client = new GrpcClient(`localhost:${port}`, await tokenFor(port, serial))
  try {
    await client.waitReady(timeoutMs)
    return await handshake(client)
  } finally {
    client.close()
  }
}
