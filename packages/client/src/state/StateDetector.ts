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
  node_key: string    // stable identity: resource_id or "className:treeDepthPath"
  content_hash: number // hash of all visible state fields
}

export class StateDetector {
  // Produces a stable hash of the tree's interactive structure (ignores transient text).
  hash(tree: AccessibilityTree): string {
    const signature = tree.nodes
      .filter(n => n.clickable || n.focused)
      .map(n => `${n.resource_id}:${n.class_name}`)
      .sort()
      .join('|')
    return createHash('sha1').update(signature).digest('hex').slice(0, 12)
  }
}
