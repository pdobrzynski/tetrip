import type { TraceAdapter, TraceMeta, UINode, ActionRequest } from './adapter'
import type { Step, TraceEntry } from '../types'

// Shape of messages sent by the serve command.
type ServerMsg =
  | { kind: 'snapshot'; nodes: RawNode[]; screenshot: string | null }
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
  scrollable?: boolean
  password?: boolean
  actions?: string[]
  role_description?: string
  bounds?: { left: number; top: number; right: number; bottom: number }
  children?: RawNode[]
}

type RawEvent = {
  type: string
  source_id?: string
  diffs?: unknown[]
  [key: string]: unknown
}

const MAX_EVENTS = 100

export class WsLiveAdapter implements TraceAdapter {
  private ws: WebSocket | null = null
  private rootNodes: UINode[] = []
  private nodes: UINode[] = []
  private ssUrl: string | null = null
  private recentEvents: TraceEntry[] = []
  private lastError: string | null = null
  private listeners: Set<() => void> = new Set()
  private paused: boolean = false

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
    scrollable: n.scrollable,
    password: n.password,
    actions: n.actions?.length ? n.actions : undefined,
    depth,
    index,
    parentId,
    children: n.children?.length ? n.children.map((c, i) => toUINode(c, depth + 1, id, i)) : undefined,
  }
}

const ROLE_MAP: Record<string, string> = {
  'android.widget.Button': 'button',
  'android.widget.ImageButton': 'button',
  'android.widget.CheckBox': 'checkbox',
  'android.widget.RadioButton': 'radio',
  'android.widget.Switch': 'switch',
  'android.widget.ToggleButton': 'toggle',
  'android.widget.EditText': 'textbox',
  'android.widget.AutoCompleteTextView': 'textbox',
  'android.widget.TextView': 'text',
  'android.widget.ImageView': 'image',
  'android.widget.ListView': 'list',
  'android.widget.RecyclerView': 'list',
  'android.widget.ScrollView': 'scrollview',
  'android.widget.HorizontalScrollView': 'scrollview',
  'android.widget.ProgressBar': 'progressbar',
  'android.widget.SeekBar': 'slider',
  'android.widget.ViewGroup': 'group',
  'android.view.View': 'view',
}

// roleDescription values that map cleanly to a Device.getByRole token.
// Only normalize the known mismatch ('image' is the natural English word, 'img' is the API token).
const ROLE_DESCRIPTION_ALIASES: Record<string, string> = {
  image: 'img',
}

function deriveRole(className: string, roleDescription: string): string | undefined {
  if (roleDescription) {
    const r = roleDescription.toLowerCase()
    return ROLE_DESCRIPTION_ALIASES[r] ?? r
  }
  if (!className) return undefined
  const exact = ROLE_MAP[className]
  if (exact) return exact
  const short = className.split('.').pop() ?? ''
  if (short.endsWith('Button')) return 'button'
  if (short.endsWith('EditText')) return 'textbox'
  if (short.endsWith('TextView')) return 'text'
  if (short.endsWith('CheckBox')) return 'checkbox'
  if (short.endsWith('RecyclerView') || short.endsWith('ListView')) return 'list'
  return undefined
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
