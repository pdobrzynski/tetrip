import { EventEmitter } from 'events'
import { GrpcClient } from '../transport/GrpcClient'
import { AccessibilityNode } from '../state/StateDetector'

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
  /** Set on NAVIGATION events: the incoming screen's resource_id (package prefix already stripped). */
  destination?: string
}

export class EventStream extends EventEmitter {
  private stream: any

  constructor(private grpc: GrpcClient) {
    super()
  }

  start(): void {
    this.stream = this.grpc.streamEvents()

    this.stream.on('data', (event: UIEvent) => {
      this.emit('event', event)
    })

    this.stream.on('error', (err: any) => {
      // CANCELLED (code 1) is expected when stop() is called during disconnect — not an error
      if (err?.code === 1) return
      this.emit('error', err)
    })

    this.stream.on('end', () => {
      this.emit('end')
    })
  }

  stop(): void {
    this.stream?.cancel()
  }
}
