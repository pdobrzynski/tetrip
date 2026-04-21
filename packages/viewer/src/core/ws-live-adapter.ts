import type { TraceAdapter, TraceMeta, UINode, ActionRequest } from './adapter'
import type { Step, TraceEntry } from '../types'

// Shape of messages sent by the serve command.
type ServerMsg =
  | { kind: 'snapshot';   nodes: RawNode[];  screenshot: string | null }
  | { kind: 'tree';       nodes: RawNode[] }
  | { kind: 'screenshot'; data: string }
  | { kind: 'event';      event: RawEvent }
  | { kind: 'error';      message: string }

type RawNode = {
  node_key?:    string
  resource_id?: string
  class_name?:  string
  text?:        string
  content_desc?: string
  clickable?:   boolean
  focused?:     boolean
  enabled?:     boolean
  scrollable?:  boolean
  bounds?:      { left: number; top: number; right: number; bottom: number }
  children?:    RawNode[]
}

type RawEvent = {
  type:      string
  source_id?: string
  diffs?:    unknown[]
  [key: string]: unknown
}

const MAX_EVENTS = 100

export class WsLiveAdapter implements TraceAdapter {
  private ws:            WebSocket | null = null
  private rootNodes:     UINode[]    = []
  private nodes:         UINode[]    = []
  private ssUrl:         string | null = null
  private recentEvents:  TraceEntry[] = []
  private lastError:     string | null = null
  private listeners:     Set<() => void> = new Set()
  private paused:        boolean = false

  constructor(private readonly wsUrl: string) {}

  async load(): Promise<void> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl)
      this.ws  = ws
      let resolved = false

      ws.onmessage = (e: MessageEvent) => {
        const msg = JSON.parse(e.data as string) as ServerMsg
        this.handleMessage(msg)
        if (!resolved && (msg.kind === 'snapshot')) {
          resolved = true
          resolve()
        }
      }

      ws.onerror = () => {
        if (!resolved) reject(new Error('WebSocket connection failed'))
      }
    })
  }

  getMeta(): TraceMeta {
    return { test: 'Live Inspector', status: undefined, duration: undefined, retries: 0 }
  }

  getSteps(): Step[] {
    return []
  }

  getScreenshotUrl(_stepIndex: number): string | null {
    return this.ssUrl
  }

  getNodes(_stepIndex: number): UINode[] {
    return this.nodes
  }

  getRootNodes(): UINode[] {
    return this.rootNodes
  }

  getRecentEvents(): TraceEntry[] {
    return this.recentEvents
  }

  getLastError(): string | null {
    return this.lastError
  }

  subscribe(cb: () => void): () => void {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }

  async performAction(action: ActionRequest): Promise<void> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('Not connected')
    }
    this.lastError = null
    this.ws.send(JSON.stringify(action))
  }

  pause(): void  { this.paused = true }
  resume(): void { this.paused = false; this.notify() }

  disconnect(): void {
    this.ws?.close()
  }

  private handleMessage(msg: ServerMsg): void {
    if (msg.kind === 'snapshot') {
      this.rootNodes = msg.nodes.map(toUINode)
      this.nodes     = flattenTree(this.rootNodes)
      this.ssUrl = msg.screenshot ? `data:image/jpeg;base64,${msg.screenshot}` : null
    } else if (msg.kind === 'tree') {
      this.rootNodes = msg.nodes.map(toUINode)
      this.nodes     = flattenTree(this.rootNodes)
    } else if (msg.kind === 'screenshot') {
      this.ssUrl = `data:image/jpeg;base64,${msg.data}`
    } else if (msg.kind === 'event') {
      this.recentEvents = [
        toTraceEntry(msg.event),
        ...this.recentEvents,
      ].slice(0, MAX_EVENTS)
    } else if (msg.kind === 'error') {
      this.lastError = msg.message
    }
    this.notify()
  }

  private notify(): void {
    if (this.paused) return
    for (const cb of this.listeners) cb()
  }
}

function toUINode(n: RawNode): UINode {
  return {
    id:          n.node_key || n.resource_id || `${n.class_name}@${n.bounds?.left},${n.bounds?.top}` || '?',
    bounds:      n.bounds ?? { left: 0, top: 0, right: 0, bottom: 0 },
    text:        n.text        || undefined,
    contentDesc: n.content_desc || undefined,
    resourceId:  n.resource_id  || undefined,
    className:   n.class_name   || undefined,
    clickable:   n.clickable,
    focused:     n.focused,
    enabled:     n.enabled,
    scrollable:  n.scrollable,
    children:    n.children?.length ? n.children.map(toUINode) : undefined,
  }
}

function flattenTree(roots: UINode[]): UINode[] {
  const result: UINode[] = []
  function walk(node: UINode) {
    result.push(node)
    for (const child of node.children ?? []) walk(child)
  }
  for (const root of roots) walk(root)
  return result
}

function toTraceEntry(e: RawEvent): TraceEntry {
  return { ms: Date.now(), kind: 'ui', ...e } as TraceEntry
}
