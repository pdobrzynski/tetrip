import type { UINode } from './adapter'

export type Suggestion = {
  code:    string   // ready-to-use device.getBy*() call
  field:   string   // which field drives this suggestion
  unique:  boolean  // true = only this node matches in current tree
  matches: number   // how many nodes match
}

/**
 * Returns ranked locator suggestions for `node` given the full `allNodes` set.
 *
 * Maps to Device API methods:
 *   resourceId  → device.getById()
 *   text        → device.getByText()
 *   contentDesc → device.getByDescription()
 *   combo       → device.locator({ ... })
 */
export function suggestLocators(node: UINode, allNodes: UINode[]): Suggestion[] {
  const suggestions: Suggestion[] = []

  // ── resourceId → getById ─────────────────────────────────────────────────
  if (node.resourceId) {
    const raw    = node.resourceId.includes(':') ? node.resourceId.split(':')[1] : node.resourceId
    const id     = raw.startsWith('id/') ? raw.slice(3) : raw
    const matches = allNodes.filter(n => {
      const r = n.resourceId?.includes(':') ? n.resourceId.split(':')[1] : n.resourceId
      return r?.startsWith('id/') ? r.slice(3) === id : r === id
    }).length
    suggestions.push({
      code:    `getById('${escape(id)}')`,
      field:   'resourceId',
      unique:  matches === 1,
      matches,
    })
  }

  // ── text → getByText ─────────────────────────────────────────────────────
  if (node.text) {
    const matches = allNodes.filter(n => n.text === node.text).length
    suggestions.push({
      code:    `getByText('${escape(node.text)}')`,
      field:   'text',
      unique:  matches === 1,
      matches,
    })
  }

  // ── contentDesc → getByDescription (only if distinct from text) ──────────
  if (node.contentDesc && node.contentDesc !== node.text) {
    const matches = allNodes.filter(n => n.contentDesc === node.contentDesc).length
    suggestions.push({
      code:    `getByDescription('${escape(node.contentDesc)}')`,
      field:   'contentDesc',
      unique:  matches === 1,
      matches,
    })
  }

  // ── className + text combo → locator() (when text alone is ambiguous) ────
  if (node.text && node.className) {
    const textSuggestion = suggestions.find(s => s.field === 'text')
    if (textSuggestion && !textSuggestion.unique) {
      const shortCls = node.className.split('.').pop() ?? node.className
      const matches = allNodes.filter(
        n => n.text === node.text && n.className?.endsWith(shortCls)
      ).length
      suggestions.push({
        code:    `locator({ text: '${escape(node.text)}', className: '${shortCls}' })`,
        field:   'className+text',
        unique:  matches === 1,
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

function escape(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
}
