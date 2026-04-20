import { createHash } from 'crypto'

export interface AccessibilityTree {
  nodes: AccessibilityNode[]
}

export interface AccessibilityNode {
  resource_id: string
  class_name: string
  text: string
  content_desc: string
  clickable: boolean
  focused: boolean
  bounds: { left: number; top: number; right: number; bottom: number }
  children: AccessibilityNode[]
  visible: boolean
  enabled: boolean
  checked: boolean
  editable: boolean
  scrollable: boolean
  node_key: string
  content_hash: number
}

const SCREEN_PATTERNS = /screen|fragment|page|activity|route/i

function stripPackagePrefix(resourceId: string): string {
  const idx = resourceId.indexOf(':id/')
  return idx >= 0 ? resourceId.slice(idx + 4) : resourceId
}

export class StateDetector {
  hash(tree: AccessibilityTree): string {
    const signature = tree.nodes
      .filter(n => n.clickable || n.focused)
      .map(n => `${n.resource_id}:${n.class_name}`)
      .sort()
      .join('|')
    return createHash('sha1').update(signature).digest('hex').slice(0, 12)
  }

  label(tree: AccessibilityTree): string {
    const ids = tree.nodes
      .map(n => stripPackagePrefix(n.resource_id))
      .filter(id => id.length > 0)

    const screenId = ids.find(id => SCREEN_PATTERNS.test(id))
    if (screenId) return screenId

    const focused = tree.nodes.find(n => n.focused)
    if (focused) {
      const id = stripPackagePrefix(focused.resource_id)
      if (id) return id
    }

    return ids[0] ?? 'unknown'
  }
}
