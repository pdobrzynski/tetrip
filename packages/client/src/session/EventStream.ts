import { EventEmitter } from 'events'
import * as grpc from '@grpc/grpc-js'
import { GrpcClient } from '../transport/GrpcClient'
import { AccessibilityNode } from '../state/StateDetector'
import { NodeDiff_Kind, UIEvent_Type } from '../generated/device'
import type { UIEvent as GeneratedUIEvent } from '../generated/device'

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
}

function mapEvent(raw: GeneratedUIEvent): UIEvent {
  return {
    type: UIEvent_Type[raw.type] as UIEvent['type'],
    source_id: raw.source_id,
    text: raw.text,
    timestamp: String(raw.timestamp),
    event_package: raw.event_package || undefined,
    destination: raw.destination || undefined,
    diffs: raw.diffs.map((d) => ({
      kind: NodeDiff_Kind[d.kind] as NodeDiffKind,
      key: d.key,
      // For REMOVED diffs the daemon omits the node body; supply a safe default.
      node: (d.node ?? { resource_id: '', class_name: '', text: '', content_desc: '', clickable: false, focused: false, bounds: { left: 0, top: 0, right: 0, bottom: 0 }, children: [], visible: false, enabled: false, checked: false, editable: false, scrollable: false, node_key: d.key, content_hash: 0 }) as AccessibilityNode,
    })),
  }
}

export class EventStream extends EventEmitter {
  private stream: grpc.ClientReadableStream<GeneratedUIEvent> | null = null
  private _stopped = false
  private _crashed = false

  get crashed(): boolean {
    return this._crashed
  }

  constructor(private grpc: GrpcClient) {
    super()
  }

  start(): void {
    this.stream = this.grpc.streamEvents()

    this.stream.on('data', (raw: GeneratedUIEvent) => {
      this.emit('event', mapEvent(raw))
    })

    this.stream.on('error', (err: Error & { code?: number }) => {
      // CANCELLED (code 1) is expected when stop() is called during disconnect — not an error
      if (err?.code === 1) return
      this._crashed = true
      this.emit('error', err)
    })

    this.stream.on('end', () => {
      if (!this._stopped) this._crashed = true
      this.emit('end')
    })
  }

  stop(): void {
    this._stopped = true
    this.stream?.cancel()
  }
}
