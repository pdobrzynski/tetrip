import { GrpcClient } from '../transport/GrpcClient.js'
import { EventEmitter } from 'events'

export class ScreenshotPoller extends EventEmitter {
  private timer: NodeJS.Timeout | null = null

  constructor(
    private grpc: GrpcClient,
    private intervalMs = 500
  ) {
    super()
  }

  start(): void {
    this.timer = setInterval(async () => {
      try {
        const frame = await this.grpc.screenshot()
        this.emit('frame', frame)
      } catch {
        // device busy - skip frame
      }
    }, this.intervalMs)
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }
}
