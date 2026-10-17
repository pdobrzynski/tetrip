import type { AccessibilityNode } from './StateDetector.js'

/**
 * Role and accessible-name matching for getByRole. Mirrors the daemon's
 * QueryMatcher; testdata/query-vectors.json is the shared contract both test.
 *
 * Compose often spreads one control over several nodes: the clickable node has
 * no role class, its label sits on a child, and the role is carried by a
 * separate, non-actionable child (e.g. an `android.widget.Button` with no text).
 * So, like a browser's accessible name, a control's role and name may come from
 * its non-actionable descendants - but never from inside a nested control.
 */

type ClassRule = (simpleName: string) => boolean

const CLASS_RULES: Record<string, ClassRule> = {
  button: (c) =>
    c.endsWith('Button') && !c.endsWith('RadioButton') && !c.endsWith('ToggleButton') && c !== 'CompoundButton',
  textbox: (c) => c.endsWith('EditText') || c.endsWith('AutoCompleteTextView'),
  checkbox: (c) => c.endsWith('CheckBox'),
  radio: (c) => c.endsWith('RadioButton'),
  switch: (c) => c.endsWith('Switch') || c.endsWith('SwitchCompat') || c.endsWith('SwitchMaterial'),
  slider: (c) => c.endsWith('SeekBar') || c.endsWith('Slider'),
  img: (c) => c.endsWith('ImageView'),
  tab: (c) => c.endsWith('TabView'),
}

/** roleDescription values that name a role differently. */
const ROLE_DESCRIPTION_ALIASES: Record<string, string> = { image: 'img' }

/** Roles of controls: the matching node itself must be actionable. */
const INTERACTIVE_ROLES = new Set(['button', 'textbox', 'checkbox', 'radio', 'switch', 'tab'])

function simpleName(className: string): string {
  return className.slice(className.lastIndexOf('.') + 1)
}

/** True when the node's own class or roleDescription carries `role`. */
export function hasOwnRole(node: AccessibilityNode, role: string): boolean {
  const r = role.toLowerCase()
  const description = (node.role_description ?? '').toLowerCase()
  if (description && (ROLE_DESCRIPTION_ALIASES[description] ?? description) === r) return true
  const rule = CLASS_RULES[r]
  return rule !== undefined && rule(simpleName(node.class_name))
}

function isActionable(n: AccessibilityNode): boolean {
  return n.clickable || n.editable || !!n.long_clickable || !!n.checkable
}

/** Tree path of a node: the part of its key after the last ':' (e.g. "w12/3/1"). */
function pathOf(n: AccessibilityNode): string {
  return n.node_key.slice(n.node_key.lastIndexOf(':') + 1)
}

/**
 * Descendants of `node` that belong to it: everything below it, except what
 * sits inside a nested actionable descendant (another control).
 */
function ownDescendants(node: AccessibilityNode, nodes: AccessibilityNode[]): AccessibilityNode[] {
  const prefix = pathOf(node) + '/'
  const below = nodes.filter((n) => pathOf(n).startsWith(prefix))
  const nested = below.filter(isActionable).map((n) => pathOf(n) + '/')
  return below.filter((n) => !isActionable(n) && !nested.some((p) => pathOf(n).startsWith(p)))
}

/** Nodes of `candidates` (in order) with `role` and, when given, accessible `name`. */
export function matchRole(
  candidates: AccessibilityNode[],
  all: AccessibilityNode[],
  role: string,
  name: string | undefined
): AccessibilityNode[] {
  const interactive = INTERACTIVE_ROLES.has(role.toLowerCase())
  return candidates.filter((node) => {
    if (interactive && !isActionable(node)) return false
    const own = hasOwnRole(node, role)
    if (!own && !interactive) return false
    const descendants = interactive || name !== undefined ? ownDescendants(node, all) : []
    if (!own && !descendants.some((d) => hasOwnRole(d, role))) return false
    if (name === undefined) return true
    return [node, ...descendants].some((n) => n.text === name || n.content_desc === name)
  })
}
