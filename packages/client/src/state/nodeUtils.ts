import type { AccessibilityNode } from './StateDetector.js'
import { deriveRole } from './roles.js'

export { deriveRole } from './roles.js'

export type NodeMeta = {
  role: string | undefined
  depth: number
  index: number
  parentId: string | undefined
}

/**
 * Walks the nested tree and returns a Map<node_key, NodeMeta> with
 * role, depth, sibling index, and parentId for every node.
 */
export function annotateTree(
  nodes: AccessibilityNode[],
  depth = 0,
  parentId: string | undefined = undefined
): Map<string, NodeMeta> {
  const result = new Map<string, NodeMeta>()
  for (let index = 0; index < nodes.length; index++) {
    const n = nodes[index]!
    result.set(n.node_key, { role: deriveRole(n.class_name), depth, index, parentId })
    for (const [k, v] of annotateTree(n.children ?? [], depth + 1, n.node_key)) {
      result.set(k, v)
    }
  }
  return result
}
