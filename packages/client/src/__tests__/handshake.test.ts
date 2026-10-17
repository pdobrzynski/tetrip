import { describe, it, expect } from 'vitest'
import * as grpc from '@grpc/grpc-js'
import { handshake, PROTOCOL_VERSION } from '../transport/handshake.js'
import type { GrpcClient } from '../transport/GrpcClient.js'
import type { HelloResponse } from '../generated/device.js'

function daemon(reply: Partial<HelloResponse> | Error): GrpcClient {
  return {
    hello: () =>
      reply instanceof Error
        ? Promise.reject(reply)
        : Promise.resolve({
            protocol: PROTOCOL_VERSION,
            version: '0.0.1',
            sdk_int: 34,
            capabilities: [],
            healthy: true,
            ...reply,
          }),
  } as unknown as GrpcClient
}

describe('handshake()', () => {
  it('returns the daemon info when the protocol matches', async () => {
    const info = await handshake(daemon({ capabilities: ['tree_version'] }))
    expect(info).toEqual({ protocol: PROTOCOL_VERSION, version: '0.0.1', sdkInt: 34, capabilities: ['tree_version'] })
  })

  it('tells the user to reinstall an older daemon', async () => {
    await expect(handshake(daemon({ protocol: PROTOCOL_VERSION - 1 }))).rejects.toThrow(/older.*moblight install/s)
  })

  it('tells the user to update the client for a newer daemon', async () => {
    await expect(handshake(daemon({ protocol: PROTOCOL_VERSION + 1 }))).rejects.toThrow(
      /newer.*Update @moblight\/client/s
    )
  })

  it('tells the user to restart a daemon that lost UiAutomation', async () => {
    await expect(handshake(daemon({ healthy: false }))).rejects.toThrow(/lost its connection.*moblight connect/s)
  })

  it('treats a daemon without the Hello RPC as outdated', async () => {
    const unimplemented = Object.assign(new Error('12 UNIMPLEMENTED: Method not found'), {
      code: grpc.status.UNIMPLEMENTED,
    })
    await expect(handshake(daemon(unimplemented))).rejects.toThrow(/predates.*moblight install/s)
  })

  it('passes other transport errors through unchanged', async () => {
    const unavailable = Object.assign(new Error('14 UNAVAILABLE: Connection refused'), {
      code: grpc.status.UNAVAILABLE,
    })
    await expect(handshake(daemon(unavailable))).rejects.toBe(unavailable)
  })
})
