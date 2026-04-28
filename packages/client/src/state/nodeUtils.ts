import type { AccessibilityNode } from './StateDetector'

export type NodeMeta = {
  role: string | undefined
  depth: number
  index: number
  parentId: string | undefined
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
  'android.view.ViewGroup': 'group',
}

export function deriveRole(className: string): string | undefined {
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
