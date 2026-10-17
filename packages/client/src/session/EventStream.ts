import { EventEmitter } from 'events'
import * as grpc from '@grpc/grpc-js'
import { GrpcClient } from '../transport/GrpcClient.js'
import { AccessibilityNode } from '../state/StateDetector.js'
import { NodeDiff_Kind, UIEvent_Type } from '../generated/device.js'
import type { UIEvent as GeneratedUIEvent } from '../generated/device.js'

export type NodeDiffKind = 'ADDED' | 'REMOVED' | 'CHANGED'

export interface NodeDiff {
  kind: NodeDiffKind
  key: string
  node: AccessibilityNode
}

export interface UIEvent {
  type: 'NODE_APPEARED' | 'NODE_DISAPPEARED' | 'TEXT_CHANGED' | 'FOCUS_CHANGED' | 'FRAME_STABLE' | 'NAVIGATION'
  source_id: string
  text: string
  timestamp: string
  diffs: NodeDiff[]
  event_package?: string
  destination?: string
  /** Daemon tree version the diffs apply to. */
  base_version: number
  /** Daemon tree version after the diffs. Equal to base_version when nothing changed. */
  tree_version: number
}

function mapEvent(raw: GeneratedUIEvent): UIEvent {
  return {
    type: UIEvent_Type[raw.type] as UIEvent['type'],
    source_id: raw.source_id,
    text: raw.text,
    timestamp: String(raw.timestamp),
    event_package: raw.event_package || undefined,
    destination: raw.destination || undefined,
    base_version: raw.base_version,
    tree_version: raw.tree_version,
    diffs: raw.diffs.map((d) => ({
      kind: NodeDiff_Kind[d.kind] as NodeDiffKind,
      key: d.key,
      node: d.node as AccessibilityNode,
    })),
  }
}

/**
 * Every event type that applies to `event`: its own `type`, plus NODE_APPEARED
 * when any diff is ADDED and NODE_DISAPPEARED when any diff is REMOVED. The
 * daemon assigns a single type per diff batch (REMOVED wins over ADDED), so a
 * screen change within one window arrives typed NODE_DISAPPEARED.
 */
export function eventTypes(event: UIEvent): UIEvent['type'][] {
  const types = new Set<UIEvent['type']>([event.type])
  if (event.diffs.some((d) => d.kind === 'ADDED')) types.add('NODE_APPEARED')
  if (event.diffs.some((d) => d.kind === 'REMOVED')) types.add('NODE_DISAPPEARED')
  return [...types]
}

/**
 * Why the stream stopped: `'crashed'` - the daemon went away; `'busy'` -
 * another client already holds the daemon's single event stream.
 */
export type StreamFailure = 'crashed' | 'busy'

/** User-facing explanation of a {@link StreamFailure}. */
export function describeStreamFailure(failure: StreamFailure): string {
  return failure === 'busy'
    ? "[moblight] Another client is connected to the daemon's event stream (only one is supported). " +
        'Close it - for example a running `moblight serve` - and re-run.'
    : '[moblight] The daemon stopped responding - the instrumentation process exited or the device ' +
        'disconnected. Restart it with `npx moblight connect` and re-run.'
}

// The daemon serves one event stream at a time. A previous session that is
// still shutting down holds it briefly, so a rejected open is retried for a
// short while before it is reported as busy.
const BUSY_RETRY_MS = 100
const BUSY_RETRY_WINDOW_MS = 3_000

export class EventStream extends EventEmitter {
  private stream: grpc.ClientReadableStream<GeneratedUIEvent> | null = null
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private _stopped = false
  private _failure: StreamFailure | null = null

  get crashed(): boolean {
    return this._failure === 'crashed'
  }

  get failure(): StreamFailure | null {
    return this._failure
  }

  constructor(private grpc: GrpcClient) {
    super()
  }

  start(): void {
    this.open(Date.now() + BUSY_RETRY_WINDOW_MS)
  }

  stop(): void {
    this._stopped = true
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.stream?.cancel()
  }

  private open(retryUntil: number): void {
    if (this._stopped) return
    const stream = this.grpc.streamEvents()
    this.stream = stream

    stream.on('data', (raw: GeneratedUIEvent) => {
      this.emit('event', mapEvent(raw))
    })

    stream.on('error', (err: Error & { code?: number }) => {
      if (stream !== this.stream || this._stopped || err?.code === grpc.status.CANCELLED) return
      if (err?.code === grpc.status.FAILED_PRECONDITION) {
        if (Date.now() < retryUntil) {
          this.stream = null
          this.retryTimer = setTimeout(() => this.open(retryUntil), BUSY_RETRY_MS)
          return
        }
        this.fail('busy')
      } else {
        this.fail('crashed')
      }
      if (this.listenerCount('error') > 0) this.emit('error', err)
    })

    stream.on('end', () => {
      if (stream !== this.stream || this._stopped) return
      if (!this._failure) this.fail('crashed')
      this.emit('end')
    })
  }

  private fail(failure: StreamFailure): void {
    this._failure = failure
    this.emit('failure', failure)
  }
}
