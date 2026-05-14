import { performance } from 'perf_hooks'
import * as grpc from '@grpc/grpc-js'
import type { DiagnosticEvent } from '../generated/device.js'
import { GrpcClient } from '../transport/GrpcClient.js'
import { Diagnostics } from './Diagnostics.js'

/**
 * Consumes the daemon's StreamDiagnostics RPC and forwards every event to
 * the local Diagnostics bus. Computes the daemon→client monotonic-clock
 * offset on the first daemon event so the viewer can plot both timelines
 * on a single axis.
 *
 * One stream per Device. Owns lifecycle: cancel on disconnect.
 *
 * Why anchor on mono, not wall:
 *   - Wall-clock alignment is sensitive to NTP drift and Android device
 *     time skew. We've seen >1s discrepancies on emulators.
 *   - Both daemon (SystemClock.elapsedRealtimeNanos) and client
 *     (performance.now) advance independently of wall time, so a single
 *     anchor point pins the timelines for the lifetime of the stream.
 */
export class DiagnosticsStreamConsumer {
  private stream: grpc.ClientReadableStream<DiagnosticEvent> | null = null
  private _stopped = false

  constructor(private readonly grpc: GrpcClient) {}

  /**
   * Open the stream. Replay-buffer=false: a fresh Device session does not
   * need pre-existing daemon events from before connect. Tests that want
   * full history can set it to true.
   */
  start({ replayBuffer = false }: { replayBuffer?: boolean } = {}): void {
    if (this.stream) return
    this.stream = this.grpc.streamDiagnostics({ replay_buffer: replayBuffer })

    this.stream.on('data', (event: DiagnosticEvent) => {
      // First event with wall_ms != 0 anchors the clocks. The daemon stamps
      // it before sending; subsequent events arrive with wall_ms == 0.
      if (event.wall_ms !== 0 && Diagnostics.daemonMonoOffsetNs === null) {
        // Capture our mono clock at receive time. There's a small RTT skew
        // here (a few ms over loopback adb-forward); good enough for the
        // viewer, and recorded once so it doesn't drift.
        const clientMonoAtReceiveNs = Math.round(performance.now() * 1e6)
        Diagnostics.setDaemonMonoOffsetNs(clientMonoAtReceiveNs - event.mono_ns)
      }
      Diagnostics.emitRaw(event)
    })

    this.stream.on('error', (err: Error & { code?: number }) => {
      // Cancelled — expected on disconnect.
      if (err?.code === grpc.status.CANCELLED) return
      // Any other error means the daemon's diagnostics stream died.
      // Don't crash the test — diagnostics are advisory. Log once.
      if (!this._stopped) {
        process.stderr.write(`[moblight] diagnostics stream error: ${err.message}\n`)
      }
    })

    this.stream.on('end', () => {
      // Daemon closed the stream — nothing to do, no recovery attempt.
      // A new Device session will open a fresh stream.
    })
  }

  stop(): void {
    this._stopped = true
    this.stream?.cancel()
    this.stream = null
  }
}
