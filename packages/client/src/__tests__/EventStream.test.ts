import { describe, it, expect, vi, afterEach } from 'vitest'
import { EventEmitter } from 'events'
import * as grpc from '@grpc/grpc-js'
import { DaemonGoneError, EventStream } from '../session/EventStream.js'
import type { GrpcClient } from '../transport/GrpcClient.js'

/** Fake GrpcClient whose streamEvents() hands out controllable streams. */
function fakeGrpc() {
  const streams: Array<EventEmitter & { cancel: () => void }> = []
  const grpcClient = {
    streamEvents: () => {
      const s = Object.assign(new EventEmitter(), { cancel: () => {} })
      streams.push(s)
      return s
    },
  } as unknown as GrpcClient
  return { grpcClient, streams }
}

const unavailable = () =>
  Object.assign(new Error('14 UNAVAILABLE: Connection dropped'), { code: grpc.status.UNAVAILABLE })
const rawEvent = { type: 0, source_id: '', text: '', timestamp: 0, diffs: [], base_version: 1, tree_version: 2 }

afterEach(() => vi.useRealTimers())

describe('EventStream reconnect', () => {
  it('recovers the route and re-opens the stream after a drop', async () => {
    vi.useFakeTimers()
    const { grpcClient, streams } = fakeGrpc()
    const recover = vi.fn().mockResolvedValue(undefined)
    const stream = new EventStream(grpcClient, recover)
    const seen: string[] = []
    stream.on('reconnecting', () => seen.push('reconnecting'))
    stream.on('reconnected', () => seen.push('reconnected'))
    stream.on('failure', () => seen.push('failure'))
    stream.on('event', () => seen.push('event'))
    stream.start()

    streams[0]!.emit('error', unavailable())
    await vi.advanceTimersByTimeAsync(300)
    expect(recover).toHaveBeenCalledTimes(1)
    expect(streams).toHaveLength(2)

    streams[1]!.emit('data', rawEvent)
    expect(seen).toEqual(['reconnecting', 'reconnected', 'event'])
    expect(stream.failure).toBeNull()
  })

  it('keeps retrying while recovery fails, then reports the daemon crashed', async () => {
    vi.useFakeTimers()
    const { grpcClient, streams } = fakeGrpc()
    const recover = vi.fn().mockRejectedValue(new Error('adb: device offline'))
    const stream = new EventStream(grpcClient, recover)
    stream.start()

    streams[0]!.emit('error', unavailable())
    await vi.advanceTimersByTimeAsync(10_000)
    expect(stream.failure).toBeNull()
    expect(recover.mock.calls.length).toBeGreaterThan(3)

    await vi.advanceTimersByTimeAsync(10_000)
    expect(stream.failure).toBe('crashed')
    expect(streams).toHaveLength(1)
  })

  it('reports the daemon crashed at once when recovery finds it is not running', async () => {
    vi.useFakeTimers()
    const { grpcClient, streams } = fakeGrpc()
    const recover = vi.fn().mockRejectedValue(new DaemonGoneError())
    const stream = new EventStream(grpcClient, recover)
    stream.start()

    streams[0]!.emit('error', unavailable())
    await vi.advanceTimersByTimeAsync(300)
    expect(stream.failure).toBe('crashed')
    expect(recover).toHaveBeenCalledTimes(1)
  })

  it('without a recovery hook reports a drop as crashed straight away', () => {
    const { grpcClient, streams } = fakeGrpc()
    const stream = new EventStream(grpcClient)
    stream.start()
    streams[0]!.emit('end')
    expect(stream.failure).toBe('crashed')
  })

  it('does not reconnect after stop()', async () => {
    vi.useFakeTimers()
    const { grpcClient, streams } = fakeGrpc()
    const recover = vi.fn().mockResolvedValue(undefined)
    const stream = new EventStream(grpcClient, recover)
    stream.start()
    stream.stop()
    streams[0]!.emit('error', unavailable())
    await vi.advanceTimersByTimeAsync(5_000)
    expect(recover).not.toHaveBeenCalled()
  })
})
