import { createRequire } from 'module'
import * as grpc from '@grpc/grpc-js'
import { GrpcClient } from './GrpcClient.js'
import { tokenFor } from './token.js'

/** Protocol this client speaks. Bump together with the daemon's Protocol.VERSION. */
export const PROTOCOL_VERSION = 5

const { version: CLIENT_VERSION } = createRequire(import.meta.url)('../../package.json') as { version: string }

export interface DaemonInfo {
  protocol: number
  version: string
  sdkInt: number
  capabilities: string[]
}

const REINSTALL = 'Reinstall it with `npx tetrip install`, then `npx tetrip connect`.'

/** What answered on the daemon port did not accept this machine's session token. */
export class DaemonRejectedError extends Error {}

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
      throw new DaemonRejectedError(
        '[tetrip] The daemon rejected this session: it was started by another `tetrip connect`, or without one, ' +
          'or another process on the device holds the daemon port. Run `npx tetrip connect` again on this machine.'
      )
    }
    if ((err as { code?: number }).code === grpc.status.UNIMPLEMENTED) {
      throw new Error(
        `[tetrip] The daemon on the device predates @tetrip/client ${CLIENT_VERSION} (protocol ${PROTOCOL_VERSION}). ${REINSTALL}`
      )
    }
    throw err
  }
  if (res.protocol < PROTOCOL_VERSION) {
    throw new Error(
      `[tetrip] The daemon on the device (${res.version || 'unknown version'}, protocol ${res.protocol}) is older than ` +
        `@tetrip/client ${CLIENT_VERSION} (protocol ${PROTOCOL_VERSION}). ${REINSTALL}`
    )
  }
  if (res.protocol > PROTOCOL_VERSION) {
    throw new Error(
      `[tetrip] The daemon on the device (${res.version || 'unknown version'}, protocol ${res.protocol}) is newer than ` +
        `@tetrip/client ${CLIENT_VERSION} (protocol ${PROTOCOL_VERSION}). Update @tetrip/client and tetrip to the same version.`
    )
  }
  if (!res.healthy) {
    throw new Error(
      '[tetrip] The daemon is running but has lost its connection to the device UI (UiAutomation). ' +
        'Restart it with `npx tetrip connect`.'
    )
  }
  return { protocol: res.protocol, version: res.version, sdkInt: res.sdk_int, capabilities: res.capabilities }
}

/** Connects to the daemon on `serial`, forwarded to `localhost:port`, and runs the handshake. Used by `tetrip run`. */
export async function checkDaemonAt(port: number, timeoutMs: number, serial?: string): Promise<DaemonInfo> {
  const client = new GrpcClient(`localhost:${port}`, await tokenFor(port, serial))
  try {
    await client.waitReady(timeoutMs)
    return await handshake(client)
  } finally {
    client.close()
  }
}
