import { EventEmitter } from 'events'
import * as grpc from '@grpc/grpc-js'
import { GrpcClient } from '../transport/GrpcClient.js'
import { AccessibilityNode } from '../state/StateDetector.js'
import { AppFailure_Kind, NodeDiff_Kind, UIEvent_Type } from '../generated/device.js'
import type { UIEvent as GeneratedUIEvent } from '../generated/device.js'

export type NodeDiffKind = 'ADDED' | 'REMOVED' | 'CHANGED'

export interface NodeDiff {
  kind: NodeDiffKind
  key: string
  node: AccessibilityNode
}

export interface UIEvent {
  type:
    | 'NODE_APPEARED'
    | 'NODE_DISAPPEARED'
    | 'TEXT_CHANGED'
    | 'FOCUS_CHANGED'
    | 'FRAME_STABLE'
    | 'NAVIGATION'
    | 'APP_FAILURE'
  source_id: string
  text: string
  timestamp: string
  diffs: NodeDiff[]
  event_package?: string
  destination?: string
  /** Set on APP_FAILURE events: a crash or ANR of any app on the device. */
  app_failure?: { kind: 'CRASH' | 'ANR'; package_name: string; pid: number; reason: string; stacktrace: string }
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
    ...(raw.app_failure && {
      app_failure: { ...raw.app_failure, kind: AppFailure_Kind[raw.app_failure.kind] as 'CRASH' | 'ANR' },
    }),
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
    ? "[tetrip] Another client is connected to the daemon's event stream (only one is supported). " +
        'Close it - for example a running `tetrip serve` - and re-run.'
    : '[tetrip] The daemon stopped - its process on the device exited, or the device disconnected. ' +
        '`tetrip run` restarts it for the next test; elsewhere restart it with `npx tetrip connect`.'
}

/**
 * Thrown by an EventStream `recover` function when the daemon's process is no
 * longer running: the stream then fails at once instead of retrying a route
 * to a daemon that is gone.
 */
export class DaemonGoneError extends Error {}

// The daemon serves one event stream at a time. A previous session that is
// still shutting down holds it briefly, so a rejected open is retried for a
// short while before it is reported as busy.
const BUSY_RETRY_MS = 100
const BUSY_RETRY_WINDOW_MS = 3_000

// A dropped stream is re-opened for this long before the daemon is reported
// gone - e.g. across an adb server restart, which removes the port forward.
const RECONNECT_WINDOW_MS = 15_000
const RECONNECT_DELAYS_MS = [250, 500, 1_000, 2_000]

export class EventStream extends EventEmitter {
  private stream: grpc.ClientReadableStream<GeneratedUIEvent> | null = null
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private _stopped = false
  private _failure: StreamFailure | null = null
  private reconnectUntil: number | null = null
  private reconnectAttempt = 0

  get crashed(): boolean {
    return this._failure === 'crashed'
  }

  get failure(): StreamFailure | null {
    return this._failure
  }

  /**
   * @param recover  Restores the route to the daemon after the stream drops
   *                 (re-forward the port, check the daemon answers). Without it,
   *                 a dropped stream is reported as crashed straight away.
   *                 Throws {@link DaemonGoneError} when there is no daemon left to reach.
   *                 Emits 'reconnecting', then 'reconnected' or 'failure'.
   * @param keepKeyboardHidden  Asked on every (re)open: whether the daemon keeps
   *                 the soft keyboard hidden while this stream is open.
   */
  constructor(
    private grpc: GrpcClient,
    private readonly recover?: () => Promise<void>,
    private readonly keepKeyboardHidden: () => boolean = () => false
  ) {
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
    const stream = this.grpc.streamEvents({ keep_keyboard_hidden: this.keepKeyboardHidden() })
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
        if (this.listenerCount('error') > 0) this.emit('error', err)
      } else {
        this.lost(err)
      }
    })

    stream.on('end', () => {
      if (stream !== this.stream || this._stopped) return
      this.lost()
    })
  }

  /** The stream dropped: try to recover the route to the daemon, or report it crashed. */
  private lost(err?: Error): void {
    this.stream = null
    if (this.recover && this.reconnectUntil === null) {
      this.reconnectUntil = Date.now() + RECONNECT_WINDOW_MS
      this.reconnectAttempt = 0
      this.emit('reconnecting')
    }
    if (!this.recover || Date.now() >= this.reconnectUntil!) {
      this.fail('crashed')
      if (err && this.listenerCount('error') > 0) this.emit('error', err)
      this.emit('end')
      return
    }
    const delay = RECONNECT_DELAYS_MS[Math.min(this.reconnectAttempt++, RECONNECT_DELAYS_MS.length - 1)]
    this.retryTimer = setTimeout(() => void this.reconnect(err), delay)
  }

  private async reconnect(err?: Error): Promise<void> {
    if (this._stopped) return
    try {
      await this.recover!()
    } catch (recoverErr) {
      if (recoverErr instanceof DaemonGoneError) this.reconnectUntil = Date.now()
      return this.lost(err)
    }
    if (this._stopped) return
    this.reconnectUntil = null
    this.open(Date.now() + BUSY_RETRY_WINDOW_MS)
    this.emit('reconnected')
  }

  private fail(failure: StreamFailure): void {
    this._failure = failure
    this.emit('failure', failure)
  }
}
