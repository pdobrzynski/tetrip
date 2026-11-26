// Locator suggestions for a node, shared by the viewer's Inspector and the
// client's "matched N elements" errors.

/** The node fields suggestions are built from. */
export interface SuggestNode {
  resourceId?: string
  text?: string
  contentDesc?: string
  className?: string
  hint?: string
  editable?: boolean
}

/** Whether `n` shows `text`, as getByText() matches it: its own text, or an input's hint. */
function showsText(n: SuggestNode, text: string): boolean {
  return n.text === text || (!!n.editable && n.hint === text)
}

export type Suggestion = {
  code: string // ready-to-use device.getBy*() call, without the `device.` prefix
  field: string // which field drives this suggestion
  unique: boolean // true = only this node matches in current tree
  matches: number // how many nodes match
}

/** The id `getById()` takes for a resource id: `com.app:id/save` → `save`. */
export function shortId(resourceId: string): string {
  const raw = resourceId.includes(':') ? (resourceId.split(':')[1] ?? resourceId) : resourceId
  return raw.startsWith('id/') ? raw.slice(3) : raw
}

/**
 * Returns ranked locator suggestions for `node` given the full `allNodes` set.
 *
 * Maps to Device API methods:
 *   resourceId  → device.getById()
 *   text        → device.getByText()
 *   contentDesc → device.getByContentDesc()
 *   combo       → device.locator({ ... })
 */
export function suggestLocators(node: SuggestNode, allNodes: SuggestNode[]): Suggestion[] {
  const suggestions: Suggestion[] = []

  // ── resourceId → getById ─────────────────────────────────────────────────
  if (node.resourceId) {
    const id = shortId(node.resourceId)
    const matches = allNodes.filter((n) => n.resourceId && shortId(n.resourceId) === id).length
    suggestions.push({
      code: `getById('${escape(id)}')`,
      field: 'resourceId',
      unique: matches === 1,
      matches,
    })
  }

  // ── text → getByText ─────────────────────────────────────────────────────
  // An input goes by its hint: its text is whatever was typed into it.
  const label = node.editable && node.hint ? node.hint : node.text
  if (label) {
    const matches = allNodes.filter((n) => showsText(n, label)).length
    suggestions.push({
      code: `getByText('${escape(label)}')`,
      field: 'text',
      unique: matches === 1,
      matches,
    })
  }

  // ── contentDesc → getByContentDesc (only if distinct from text) ──────────
  if (node.contentDesc && node.contentDesc !== label) {
    const matches = allNodes.filter((n) => n.contentDesc === node.contentDesc).length
    suggestions.push({
      code: `getByContentDesc('${escape(node.contentDesc)}')`,
      field: 'contentDesc',
      unique: matches === 1,
      matches,
    })
  }

  // ── className + text combo → locator() (when text alone is ambiguous) ────
  if (label && node.className) {
    const textSuggestion = suggestions.find((s) => s.field === 'text')
    if (textSuggestion && !textSuggestion.unique) {
      const shortCls = node.className.split('.').pop() ?? node.className
      const matches = allNodes.filter((n) => showsText(n, label) && n.className?.endsWith(shortCls)).length
      suggestions.push({
        code: `locator({ text: '${escape(label)}', className: '${shortCls}' })`,
        field: 'className+text',
        unique: matches === 1,
        matches,
      })
    }
  }

  // Sort: unique first, then by field priority
  const order = ['resourceId', 'text', 'contentDesc', 'className+text']
  return suggestions.sort((a, b) => {
    if (a.unique !== b.unique) return a.unique ? -1 : 1
    return order.indexOf(a.field) - order.indexOf(b.field)
  })
}

export function escape(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
}
