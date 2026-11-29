import { createHash } from 'crypto'

export interface AccessibilityTree {
  nodes: AccessibilityNode[]
  /** Daemon tree version this snapshot corresponds to (0 when unknown). */
  version?: number
}

export interface AccessibilityNode {
  resource_id: string
  class_name: string
  text: string
  content_desc: string
  hint?: string
  package_name?: string
  clickable: boolean
  long_clickable?: boolean
  focusable?: boolean
  focused: boolean
  selected?: boolean
  checkable?: boolean
  checked: boolean
  editable: boolean
  scrollable: boolean
  visible: boolean
  enabled: boolean
  password?: boolean
  /** What a screen reader stops on; in Compose, the node that merges its children's text (clickable, toggleable, ...). */
  screen_reader_focusable?: boolean
  actions?: string[]
  bounds: { left: number; top: number; right: number; bottom: number }
  /**
   * `<resource_id or class_name>:<tree path>`, e.g. `android.widget.Button:w12/0/3`.
   * The tree is a flat list in walk order; a node's ancestors are the nodes
   * whose path (after the last `:`) is a prefix of its own followed by `/`.
   */
  node_key: string
  content_hash: number
  role_description?: string
  /** Window the node belongs to (AccessibilityWindowInfo id; -1 when windows are unavailable). */
  window_id?: number
  /** `application`, `system`, `accessibility_overlay`, ... */
  window_type?: string
}

const SCREEN_PATTERNS = /screen|fragment|page|activity|route/i

function stripPackagePrefix(resourceId: string): string {
  const idx = resourceId.indexOf(':id/')
  return idx >= 0 ? resourceId.slice(idx + 4) : resourceId
}

export class StateDetector {
  hash(tree: AccessibilityTree): string {
    const signature = tree.nodes
      .filter((n) => n.clickable || n.focused)
      .map((n) => `${n.resource_id}:${n.class_name}`)
      .sort()
      .join('|')
    return createHash('sha1').update(signature).digest('hex').slice(0, 12)
  }

  label(tree: AccessibilityTree): string {
    const ids = tree.nodes.map((n) => stripPackagePrefix(n.resource_id)).filter((id) => id.length > 0)
    const screenIds = ids.filter((id) => SCREEN_PATTERNS.test(id))
    if (screenIds.length > 0) return screenIds[screenIds.length - 1]!

    const focused = tree.nodes.find((n) => n.focused)
    if (focused) {
      const id = stripPackagePrefix(focused.resource_id)
      if (id) return id
    }

    return ids[0] ?? 'unknown'
  }
}
