import type { TraceAdapter, TraceMeta, UINode, ActionRequest } from './adapter'
import type { NetworkTraceEntry, Step, TraceDiff, UITraceEntry } from '../types'
import { deriveRole } from '@tetrip/shared/roles'

// Shape of messages sent by the serve command.
/** A network exchange from serve's network panel: the trace entry's fields, with an id and a start time. */
export type LiveNetworkEntry = Omit<NetworkTraceEntry, 'ms' | 'kind'> & { id: number; at: number }

type ServerMsg =
  | {
      kind: 'snapshot'
      nodes: RawNode[]
      screenshot: string | null
      network?: { inspect: string[]; app: string | null; entries: LiveNetworkEntry[] } | null
    }
  | { kind: 'network'; entry: LiveNetworkEntry }
  | { kind: 'tree'; nodes: RawNode[] }
  | { kind: 'screenshot'; data: string }
  | { kind: 'event'; event: RawEvent }
  | { kind: 'error'; message: string }

type RawNode = {
  node_key?: string
  resource_id?: string
  class_name?: string
  text?: string
  content_desc?: string
  hint?: string
  package_name?: string
  clickable?: boolean
  long_clickable?: boolean
  focusable?: boolean
  focused?: boolean
  selected?: boolean
  checkable?: boolean
  checked?: boolean
  enabled?: boolean
  editable?: boolean
  scrollable?: boolean
  password?: boolean
  actions?: string[]
  role_description?: string
  bounds?: { left: number; top: number; right: number; bottom: number }
  children?: RawNode[]
}

type RawDiff = {
  kind?: string
  key?: string
  text?: string
  visible?: boolean
  node?: RawNode | null
}

type RawEvent = {
  type?: string
  source_id?: string
  text?: string
  diffs?: RawDiff[]
}

const MAX_EVENTS = 100
/** Network exchanges kept in the panel; the oldest go first. */
const MAX_NETWORK = 2000

export class WsLiveAdapter implements TraceAdapter {
  private ws: WebSocket | null = null
  private rootNodes: UINode[] = []
  private nodes: UINode[] = []
  private ssUrl: string | null = null
  private recentEvents: UITraceEntry[] = []
  private lastError: string | null = null
  private listeners: Set<() => void> = new Set()
  private paused: boolean = false
  private network: { inspect: string[]; app: string | null; entries: LiveNetworkEntry[] } | null = null

  constructor(private readonly wsUrl: string) {}

  async load(): Promise<void> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl)
      this.ws = ws
      let resolved = false

      ws.onmessage = (e: MessageEvent) => {
        const msg = JSON.parse(e.data as string) as ServerMsg
        this.handleMessage(msg)
        if (!resolved && msg.kind === 'snapshot') {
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

  getRecentEvents(): UITraceEntry[] {
    return this.recentEvents
  }

  /** Null when serve runs with --no-network. */
  getNetwork(): { inspect: string[]; app: string | null; entries: LiveNetworkEntry[] } | null {
    return this.network
  }

  clearNetwork(): void {
    if (this.network) this.network = { ...this.network, entries: [] }
    this.notify()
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

  pause(): void {
    this.paused = true
  }
  resume(): void {
    this.paused = false
    this.notify()
  }

  disconnect(): void {
    this.ws?.close()
  }

  private handleMessage(msg: ServerMsg): void {
    if (msg.kind === 'snapshot') {
      this.rootNodes = msg.nodes.map((n, i) => toUINode(n, 0, undefined, i))
      this.nodes = flattenTree(this.rootNodes)
      this.ssUrl = msg.screenshot ? `data:image/jpeg;base64,${msg.screenshot}` : null
      this.network = msg.network ?? null
    } else if (msg.kind === 'network') {
      if (this.network)
        this.network = { ...this.network, entries: [...this.network.entries, msg.entry].slice(-MAX_NETWORK) }
    } else if (msg.kind === 'tree') {
      this.rootNodes = msg.nodes.map((n, i) => toUINode(n, 0, undefined, i))
      this.nodes = flattenTree(this.rootNodes)
    } else if (msg.kind === 'screenshot') {
      this.ssUrl = `data:image/jpeg;base64,${msg.data}`
    } else if (msg.kind === 'event') {
      this.recentEvents = [toTraceEntry(msg.event), ...this.recentEvents].slice(0, MAX_EVENTS)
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

function toUINode(n: RawNode, depth = 0, parentId: string | undefined = undefined, index = 0): UINode {
  const id = n.node_key || n.resource_id || `${n.class_name}@${n.bounds?.left},${n.bounds?.top}` || '?'
  return {
    id,
    bounds: n.bounds ?? { left: 0, top: 0, right: 0, bottom: 0 },
    text: n.text || undefined,
    contentDesc: n.content_desc || undefined,
    hint: n.hint || undefined,
    resourceId: n.resource_id || undefined,
    className: n.class_name || undefined,
    packageName: n.package_name || undefined,
    role: deriveRole(n.class_name ?? '', n.role_description ?? ''),
    roleDescription: n.role_description || undefined,
    clickable: n.clickable,
    longClickable: n.long_clickable,
    focusable: n.focusable,
    focused: n.focused,
    selected: n.selected,
    checkable: n.checkable,
    checked: n.checked,
    enabled: n.enabled,
    editable: n.editable,
    scrollable: n.scrollable,
    password: n.password,
    actions: n.actions?.length ? n.actions : undefined,
    depth,
    index,
    parentId,
    children: n.children?.length ? n.children.map((c, i) => toUINode(c, depth + 1, id, i)) : undefined,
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

function toTraceEntry(e: RawEvent): UITraceEntry {
  return {
    ms: Date.now(),
    kind: 'ui',
    type: e.type ?? '',
    source_id: e.source_id ?? '',
    text: e.text ?? '',
    diffs: (e.diffs ?? []).map(toTraceDiff),
  }
}

function toTraceDiff(d: RawDiff): TraceDiff {
  if (d.node !== undefined) {
    return {
      kind: d.kind ?? '',
      key: d.key ?? '',
      node: d.node
        ? {
            node_key: d.node.node_key,
            resource_id: d.node.resource_id,
            class_name: d.node.class_name,
            text: d.node.text,
            content_desc: d.node.content_desc,
            bounds: d.node.bounds,
            clickable: d.node.clickable,
            focused: d.node.focused,
            enabled: d.node.enabled,
            checked: d.node.checked,
            scrollable: d.node.scrollable,
          }
        : null,
    }
  }
  return {
    kind: d.kind ?? '',
    key: d.key ?? '',
    text: d.text ?? '',
    visible: d.visible ?? false,
  }
}
