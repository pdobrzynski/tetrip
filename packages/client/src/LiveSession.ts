import { GrpcClient } from './transport/GrpcClient.js'
import { tokenFor } from './transport/token.js'
import { EventStream, UIEvent, NodeDiff } from './session/EventStream.js'
import { ScreenshotPoller } from './session/ScreenshotPoller.js'
import { AccessibilityNode, AccessibilityTree } from './state/StateDetector.js'

type EventCallback = (event: UIEvent) => void
type ScreenshotCallback = (jpegBuf: Buffer) => void

/**
 * High-level live session: gRPC + event stream + screenshot polling.
 * Maintains a flat node map updated by diffs, avoiding full getTree() calls
 * on every event.
 */
export class LiveSession {
  private readonly events: EventStream
  private readonly screenshots: ScreenshotPoller
  private nodeMap = new Map<string, AccessibilityNode>()
  private treeVersion = 0
  private resyncing: Promise<void> | null = null

  private constructor(private readonly grpc: GrpcClient) {
    this.events = new EventStream(grpc)
    this.screenshots = new ScreenshotPoller(grpc, 500)
  }

  static async connect(grpcPort = 7777): Promise<LiveSession> {
    const grpc = new GrpcClient(`localhost:${grpcPort}`, await tokenFor(grpcPort))
    await grpc.waitReady(5000)
    return new LiveSession(grpc)
  }

  async initialSnapshot(): Promise<{ nodes: AccessibilityNode[]; screenshot: Buffer | null }> {
    const [tree, frame] = await Promise.allSettled([this.grpc.getTree(), this.grpc.screenshot()])

    if (tree.status === 'fulfilled') this.replaceNodes(tree.value)

    return {
      nodes: Array.from(this.nodeMap.values()),
      screenshot: frame.status === 'fulfilled' ? frame.value.jpeg : null,
    }
  }

  get currentNodes(): AccessibilityNode[] {
    return Array.from(this.nodeMap.values())
  }

  start(onEvent: EventCallback, onFrame: ScreenshotCallback): void {
    this.events.on('event', (event: UIEvent) => {
      if (this.applyEvent(event)) onEvent(event)
      else
        this.resync().then(
          () => onEvent(event),
          () => {}
        )
    })
    this.screenshots.on('frame', (f: { jpeg: Buffer }) => onFrame(f.jpeg))
    this.events.start()
    this.screenshots.start()
  }

  async tap(nodeId: string): Promise<void> {
    const r = await this.grpc.interact({ node_key: nodeId, tap: true, scroll_into_view: false, wait: undefined })
    if (!r.success) throw new Error(r.error)
  }

  async longPress(nodeId: string): Promise<void> {
    const r = await this.grpc.interact({ node_key: nodeId, long_press: true, scroll_into_view: false, wait: undefined })
    if (!r.success) throw new Error(r.error)
  }

  async type(text: string): Promise<void> {
    const r = await this.grpc.type({ text })
    if (!r.success) throw new Error(r.error)
  }

  async scroll(nodeId: string, direction: 'up' | 'down' | 'left' | 'right'): Promise<void> {
    const forward = direction === 'down' || direction === 'right'
    const r = await this.grpc.scroll({ node_key: nodeId, forward })
    if (!r.success) throw new Error(r.error)
  }

  async goBack(): Promise<void> {
    const r = await this.grpc.goBack()
    if (!r.success) throw new Error(r.error)
  }

  stop(): void {
    this.events.stop()
    this.screenshots.stop()
    this.grpc.close()
  }

  /** Returns false when the event doesn't follow the current snapshot and a resync is needed. */
  private applyEvent(event: UIEvent): boolean {
    if (!event.tree_version) {
      this.applyDiffs(event.diffs ?? [])
      return true
    }
    if (event.tree_version <= this.treeVersion) return true
    if (event.base_version !== this.treeVersion) return false
    this.applyDiffs(event.diffs ?? [])
    this.treeVersion = event.tree_version
    return true
  }

  private resync(): Promise<void> {
    this.resyncing ??= this.grpc
      .getTree()
      .then((tree) => this.replaceNodes(tree))
      .finally(() => {
        this.resyncing = null
      })
    return this.resyncing
  }

  private replaceNodes(tree: AccessibilityTree): void {
    this.nodeMap.clear()
    for (const n of tree.nodes) this.nodeMap.set(nodeKey(n), n)
    this.treeVersion = tree.version ?? 0
  }

  private applyDiffs(diffs: NodeDiff[]): void {
    for (const d of diffs) {
      if (d.kind === 'ADDED' || d.kind === 'CHANGED') this.nodeMap.set(d.key, d.node)
      else if (d.kind === 'REMOVED') this.nodeMap.delete(d.key)
    }
  }
}

function nodeKey(n: AccessibilityNode): string {
  return (
    n.node_key ||
    n.resource_id ||
    `${n.class_name}@${n.bounds?.left},${n.bounds?.top},${n.bounds?.right},${n.bounds?.bottom}`
  )
}
