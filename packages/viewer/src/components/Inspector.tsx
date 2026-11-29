import { useState } from 'react'
import type { UINode, ActionRequest } from '../core/adapter'
import type { TraceDiff, UITraceEntry } from '../types'
import { suggestLocators } from '../core/locator-suggest'
import { Button, Tab, Tabs, tint } from './ui'

type ListTab = 'nodes' | 'events'

// ── Default export - combined panel used by TraceViewer ───────────────────────

type Props = {
  nodes: UINode[]
  selectedNodeId: string | null
  onSelectNode: (id: string) => void
  events: UITraceEntry[]
  onAction?: (action: ActionRequest) => void
  hoveredNodeId?: string | null
  onHoverNode?: (id: string | null) => void
  /** A Network tab that opens the network panel below, rather than switching this panel. */
  network?: { count: number; open: boolean; toggle: () => void }
}

export default function Inspector({
  nodes,
  selectedNodeId,
  onSelectNode,
  events,
  onAction,
  hoveredNodeId,
  onHoverNode,
  network,
}: Props) {
  const [tab, setTab] = useState<ListTab>('nodes')
  const selectedNode = nodes.find((n) => n.id === selectedNodeId) ?? null

  return (
    <div
      style={{
        width: 360,
        flexShrink: 0,
        display: 'flex',
        flexDirection: 'column',
        borderLeft: '1px solid var(--color-border)',
        overflow: 'hidden',
        background: 'var(--color-surface)',
      }}
    >
      {/* Tab bar - Network opens the panel below instead of switching this one */}
      <Tabs style={{ height: 41 }}>
        <Tab active={tab === 'nodes'} onClick={() => setTab('nodes')} count={nodes.length}>
          Nodes
        </Tab>
        <Tab active={tab === 'events'} onClick={() => setTab('events')} count={events.length}>
          Events
        </Tab>
        {network && (
          <Tab
            active={network.open}
            onClick={network.toggle}
            count={network.count}
            trailing={<span style={{ marginLeft: 5, fontSize: 10 }}>{network.open ? '▾' : '▴'}</span>}
            title={network.open ? 'Close the network panel' : 'Open the network panel below'}
          >
            Network
          </Tab>
        )}
      </Tabs>

      {/* Top - scrollable list */}
      <div style={{ flex: 1, overflowY: 'auto', minHeight: 60, borderBottom: '1px solid var(--color-border)' }}>
        {tab === 'nodes' ? (
          nodes.length === 0 ? (
            <EmptyState>No nodes - available in live mode</EmptyState>
          ) : (
            nodes.map((n) => (
              <NodeRow
                key={n.id}
                node={n}
                active={n.id === selectedNodeId}
                hovered={n.id === hoveredNodeId}
                onClick={() => onSelectNode(n.id)}
                onMouseEnter={() => onHoverNode?.(n.id)}
                onMouseLeave={() => onHoverNode?.(null)}
              />
            ))
          )
        ) : (
          <EventList events={events} />
        )}
      </div>

      {/* Bottom - Properties + Locators + Actions */}
      <div style={{ flexShrink: 0, overflowY: 'auto', maxHeight: '55%' }}>
        {selectedNode ? (
          <>
            <div style={{ borderBottom: '1px solid var(--color-border)' }}>
              <SectionLabel>Properties</SectionLabel>
              <NodeProperties node={selectedNode} />
            </div>
            <div style={{ borderBottom: '1px solid var(--color-border)' }}>
              <SectionLabel>Locators</SectionLabel>
              <LocatorSuggestions node={selectedNode} allNodes={nodes} />
            </div>
          </>
        ) : (
          <EmptyState>{nodes.length === 0 ? 'No nodes to inspect' : 'Select a node'}</EmptyState>
        )}
        {onAction && (
          <div style={{ borderBottom: '1px solid var(--color-border)' }}>
            <SectionLabel>Actions</SectionLabel>
            <ActionPanel selectedNodeId={selectedNodeId} onAction={onAction} includeGoBack />
          </div>
        )}
      </div>
    </div>
  )
}

// ── AppSourcePanel - left panel used by LiveViewer ────────────────────────────

type AppSourceProps = {
  nodes: UINode[]
  rootNodes?: UINode[]
  events: UITraceEntry[]
  selectedNodeId: string | null
  onSelectNode: (id: string) => void
  hoveredNodeId?: string | null
  onHoverNode?: (id: string | null) => void
}

export function AppSourcePanel({
  nodes,
  rootNodes,
  events,
  selectedNodeId,
  onSelectNode,
  hoveredNodeId,
  onHoverNode,
}: AppSourceProps) {
  const [tab, setTab] = useState<ListTab>('nodes')

  return (
    <div
      style={{
        width: 310,
        flexShrink: 0,
        display: 'flex',
        flexDirection: 'column',
        borderRight: '1px solid var(--color-border)',
        overflow: 'hidden',
        background: 'var(--color-surface)',
      }}
    >
      <PanelHeader>App Source</PanelHeader>

      <Tabs style={{ height: 41 }}>
        <Tab active={tab === 'nodes'} onClick={() => setTab('nodes')} count={nodes.length}>
          Nodes
        </Tab>
        <Tab active={tab === 'events'} onClick={() => setTab('events')} count={events.length}>
          Events
        </Tab>
      </Tabs>

      <div style={{ flex: 1, overflowY: 'auto' }}>
        {tab === 'nodes' ? (
          nodes.length === 0 ? (
            <EmptyState>No nodes - available in live mode</EmptyState>
          ) : rootNodes ? (
            <NodeTree
              rootNodes={rootNodes}
              selectedNodeId={selectedNodeId}
              hoveredNodeId={hoveredNodeId}
              onSelect={onSelectNode}
              onHover={onHoverNode}
            />
          ) : (
            nodes.map((n) => (
              <NodeRow
                key={n.id}
                node={n}
                active={n.id === selectedNodeId}
                hovered={n.id === hoveredNodeId}
                onClick={() => onSelectNode(n.id)}
                onMouseEnter={() => onHoverNode?.(n.id)}
                onMouseLeave={() => onHoverNode?.(null)}
              />
            ))
          )
        ) : (
          <EventList events={events} />
        )}
      </div>
    </div>
  )
}

// ── Tree view ─────────────────────────────────────────────────────────────────

function NodeTree({
  rootNodes,
  selectedNodeId,
  hoveredNodeId,
  onSelect,
  onHover,
}: {
  rootNodes: UINode[]
  selectedNodeId: string | null
  hoveredNodeId?: string | null
  onSelect: (id: string) => void
  onHover?: (id: string | null) => void
}) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(rootNodes.map((n) => n.id)))

  function toggle(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <>
      {rootNodes.map((n) => (
        <TreeNode
          key={n.id}
          node={n}
          depth={0}
          selectedNodeId={selectedNodeId}
          hoveredNodeId={hoveredNodeId}
          onSelect={onSelect}
          onHover={onHover}
          expanded={expanded}
          onToggle={toggle}
        />
      ))}
    </>
  )
}

function TreeNode({
  node,
  depth,
  selectedNodeId,
  hoveredNodeId,
  onSelect,
  onHover,
  expanded,
  onToggle,
}: {
  node: UINode
  depth: number
  selectedNodeId: string | null
  hoveredNodeId?: string | null
  onSelect: (id: string) => void
  onHover?: (id: string | null) => void
  expanded: Set<string>
  onToggle: (id: string) => void
}) {
  const hasChildren = (node.children?.length ?? 0) > 0
  const isExpanded = expanded.has(node.id)
  const active = node.id === selectedNodeId
  const hovered = node.id === hoveredNodeId
  const typeLabel = node.role ?? node.className?.split('.').pop() ?? node.id
  const shortId = node.resourceId?.split(':id/').pop()
  const preview = node.text || node.contentDesc

  return (
    <>
      <div
        onClick={() => onSelect(node.id)}
        onMouseEnter={() => onHover?.(node.id)}
        onMouseLeave={() => onHover?.(null)}
        style={{
          display: 'flex',
          alignItems: 'center',
          height: 26,
          paddingLeft: 6 + depth * 14,
          paddingRight: 10,
          background: active ? 'var(--color-selected)' : hovered ? 'var(--color-hover)' : 'transparent',
          borderLeft: active ? '2px solid var(--color-accent)' : '2px solid transparent',
          cursor: 'pointer',
          userSelect: 'none',
        }}
      >
        <span
          onClick={(e) => {
            e.stopPropagation()
            if (hasChildren) onToggle(node.id)
          }}
          style={{
            width: 16,
            fontSize: 8,
            flexShrink: 0,
            textAlign: 'center',
            color: hasChildren ? 'var(--color-muted)' : 'transparent',
            cursor: hasChildren ? 'pointer' : 'default',
          }}
        >
          {hasChildren ? (isExpanded ? '▼' : '▶') : ''}
        </span>
        <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          <span
            style={{
              fontSize: 12,
              fontWeight: active ? 600 : 400,
              color: active ? 'var(--color-text-strong)' : 'var(--color-text)',
            }}
          >
            {typeLabel}
          </span>
          {shortId && (
            <span
              style={{
                fontSize: 10,
                color: 'var(--color-accent)',
                marginLeft: 5,
                fontFamily: 'ui-monospace, Menlo, Consolas, monospace',
              }}
            >
              #{shortId}
            </span>
          )}
          {preview && (
            <span
              style={{
                fontSize: 11,
                color: 'var(--color-muted)',
                marginLeft: 6,
                fontStyle: 'italic',
              }}
            >
              "{preview}"
            </span>
          )}
        </span>
        {node.checked && (
          <span style={{ fontSize: 9, color: 'var(--color-pass)', flexShrink: 0, marginLeft: 4 }}>check</span>
        )}
        {node.enabled === false && (
          <span style={{ fontSize: 9, color: 'var(--color-fail)', flexShrink: 0, marginLeft: 4 }}>off</span>
        )}
        {node.clickable && (
          <span style={{ fontSize: 9, color: 'var(--color-pass)', flexShrink: 0, marginLeft: 4 }}>tap</span>
        )}
      </div>
      {hasChildren &&
        isExpanded &&
        node.children!.map((child) => (
          <TreeNode
            key={child.id}
            node={child}
            depth={depth + 1}
            selectedNodeId={selectedNodeId}
            hoveredNodeId={hoveredNodeId}
            onSelect={onSelect}
            onHover={onHover}
            expanded={expanded}
            onToggle={onToggle}
          />
        ))}
    </>
  )
}

// ── ElementInspector - right panel used by LiveViewer ────────────────────────

type ElementInspectorProps = {
  nodes: UINode[]
  selectedNodeId: string | null
  onAction?: (action: ActionRequest) => void
}

export function ElementInspector({ nodes, selectedNodeId, onAction }: ElementInspectorProps) {
  const selectedNode = nodes.find((n) => n.id === selectedNodeId) ?? null

  return (
    <div
      style={{
        width: 390,
        flexShrink: 0,
        display: 'flex',
        flexDirection: 'column',
        borderLeft: '1px solid var(--color-border)',
        overflow: 'hidden',
        background: 'var(--color-surface)',
      }}
    >
      <PanelHeader>{selectedNode ? 'Selected Element' : 'Inspector'}</PanelHeader>

      <div style={{ flex: 1, overflowY: 'auto' }}>
        {selectedNode ? (
          <>
            <div style={{ borderBottom: '1px solid var(--color-border)' }}>
              <SectionLabel>Properties</SectionLabel>
              <NodeProperties node={selectedNode} />
            </div>
            <div style={{ borderBottom: '1px solid var(--color-border)' }}>
              <SectionLabel>Locators</SectionLabel>
              <LocatorSuggestions node={selectedNode} allNodes={nodes} />
            </div>
          </>
        ) : (
          <EmptyState>{nodes.length === 0 ? 'No nodes to inspect' : 'Select a node'}</EmptyState>
        )}
        {onAction && (
          <div>
            <SectionLabel>Actions</SectionLabel>
            <ActionPanel selectedNodeId={selectedNodeId} onAction={onAction} />
          </div>
        )}
      </div>
    </div>
  )
}

// ── Node list ─────────────────────────────────────────────────────────────────

function NodeRow({
  node,
  active,
  hovered,
  onClick,
  onMouseEnter,
  onMouseLeave,
}: {
  node: UINode
  active: boolean
  hovered?: boolean
  onClick: () => void
  onMouseEnter?: () => void
  onMouseLeave?: () => void
}) {
  const bg = active ? 'var(--color-selected)' : hovered ? 'var(--color-hover)' : 'transparent'
  return (
    <button
      onClick={onClick}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      style={{
        width: '100%',
        textAlign: 'left',
        height: 28,
        padding: '0 12px 0 16px',
        background: bg,
        border: 'none',
        borderLeft: active ? '2px solid var(--color-accent)' : '2px solid transparent',
        cursor: 'pointer',
        color: 'inherit',
        display: 'flex',
        alignItems: 'center',
        gap: 6,
      }}
    >
      <span style={{ fontFamily: 'monospace', fontSize: 10, color: 'var(--color-muted)', flexShrink: 0 }}>□</span>
      <span
        style={{
          fontSize: 12,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          color: active ? 'var(--color-text-strong)' : 'var(--color-text)',
          fontWeight: active ? 600 : 400,
          flex: 1,
        }}
      >
        {node.text ?? node.id}
      </span>
      {node.clickable && <span style={{ fontSize: 10, color: 'var(--color-pass)', flexShrink: 0 }}>tap</span>}
    </button>
  )
}

// ── Properties ────────────────────────────────────────────────────────────────

function NodeProperties({ node }: { node: UINode }) {
  const { left, top, right, bottom } = node.bounds
  const rows: [string, string][] = [
    ['bounds', `${left},${top}  ${right - left}×${bottom - top}`],
    ...(node.role ? [['role', node.role] as [string, string]] : []),
    ...(node.roleDescription && node.roleDescription.toLowerCase() !== node.role
      ? [['roleDescription', node.roleDescription] as [string, string]]
      : []),
    ...(node.resourceId ? [['resourceId', node.resourceId] as [string, string]] : []),
    ...(node.text ? [['text', node.text] as [string, string]] : []),
    ...(node.contentDesc ? [['contentDesc', node.contentDesc] as [string, string]] : []),
    ...(node.hint ? [['hint', node.hint] as [string, string]] : []),
    ...(node.className ? [['class', shortClass(node.className)] as [string, string]] : []),
  ]
  const stateFlags = [
    node.clickable && 'clickable',
    node.longClickable && 'longClick',
    node.scrollable && 'scrollable',
    node.checkable && 'checkable',
    node.checked && 'checked',
    node.focusable && 'focusable',
    node.focused && 'focused',
    node.selected && 'selected',
    node.password && 'password',
    node.enabled === false && 'disabled',
  ].filter(Boolean) as string[]

  return (
    <div style={{ padding: '4px 16px 12px' }}>
      {rows.map(([k, v]) => (
        <div key={k} style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0', gap: 8 }}>
          <span style={{ color: 'var(--color-muted)', flexShrink: 0, fontSize: 12 }}>{k}</span>
          <span
            style={{
              fontFamily: 'monospace',
              fontSize: 12,
              wordBreak: 'break-all',
              color: 'var(--color-text)',
              textAlign: 'right',
            }}
          >
            {v}
          </span>
        </div>
      ))}
      {stateFlags.length > 0 && (
        <div style={{ display: 'flex', gap: 4, marginTop: 6, flexWrap: 'wrap' }}>
          {stateFlags.map((f) => (
            <span
              key={f}
              style={{
                padding: '2px 8px',
                borderRadius: 999,
                fontSize: 11,
                fontWeight: 500,
                background: tint(f === 'disabled' ? 'var(--color-fail)' : 'var(--color-accent)', 12),
                color: f === 'disabled' ? 'var(--color-fail)' : 'var(--color-accent)',
              }}
            >
              {f}
            </span>
          ))}
        </div>
      )}
      {node.actions && node.actions.length > 0 && (
        <div style={{ marginTop: 8 }}>
          <span style={{ fontSize: 10, color: 'var(--color-muted)', display: 'block', marginBottom: 4 }}>actions</span>
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
            {node.actions.map((a) => (
              <span
                key={a}
                style={{
                  padding: '2px 8px',
                  borderRadius: 999,
                  fontSize: 11,
                  fontFamily: 'ui-monospace, Menlo, Consolas, monospace',
                  background: tint('var(--color-pass)', 12),
                  color: 'var(--color-pass)',
                }}
              >
                {a}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

// ── Locators ──────────────────────────────────────────────────────────────────

function LocatorSuggestions({ node, allNodes }: { node: UINode; allNodes: UINode[] }) {
  const [copied, setCopied] = useState<string | null>(null)
  const suggestions = suggestLocators(node, allNodes)

  if (!suggestions.length) return <EmptyState>No unique locator found</EmptyState>

  function copy(code: string) {
    navigator.clipboard
      .writeText(code)
      .then(() => {
        setCopied(code)
        setTimeout(() => setCopied(null), 1500)
      })
      .catch(() => {})
  }

  return (
    <div style={{ padding: '4px 0 10px' }}>
      {suggestions.map((s) => (
        <div
          key={s.field}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '4px 16px',
            gap: 6,
            background: 'transparent',
            cursor: 'pointer',
          }}
          onClick={() => copy(s.code)}
          onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--color-hover)')}
          onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
          title={s.unique ? 'Unique match - click to copy' : `${s.matches} matches - click to copy`}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              flex: 1,
              minWidth: 0,
              background: 'var(--color-surface2)',
              border: '1px solid var(--color-border)',
              padding: '5px 10px',
              borderRadius: 8,
            }}
          >
            <span style={{ fontSize: 8, flexShrink: 0, color: s.unique ? 'var(--color-pass)' : 'var(--color-warn)' }}>
              {s.unique ? '●' : '○'}
            </span>
            <code
              style={{
                fontSize: 11,
                flex: 1,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                color: 'var(--color-text)',
              }}
            >
              {s.code}
            </code>
            {!s.unique && <span style={{ fontSize: 9, color: 'var(--color-muted)', flexShrink: 0 }}>×{s.matches}</span>}
          </div>
          <span style={{ fontSize: 11, color: 'var(--color-accent)', flexShrink: 0, minWidth: 36, textAlign: 'right' }}>
            {copied === s.code ? 'copied!' : 'copy'}
          </span>
        </div>
      ))}
    </div>
  )
}

function shortClass(className: string): string {
  return className.split('.').pop() ?? className
}

// ── Events ────────────────────────────────────────────────────────────────────

function eventColor(type: string): string {
  const t = type.toUpperCase()
  if (t.includes('CLICK') || t.includes('TAP')) return 'var(--color-pass)'
  if (t.includes('TEXT') || t.includes('CHANGED') || t.includes('TYPE')) return 'var(--color-warn)'
  if (t.includes('ERROR')) return 'var(--color-fail)'
  if (t.includes('FOCUS')) return 'var(--color-accent)'
  return 'var(--color-text-strong)'
}

function EventList({ events }: { events: UITraceEntry[] }) {
  if (!events.length) return <EmptyState>No UI events for this step</EmptyState>

  const baseMs = Math.min(...events.map((e) => e.ms))

  return (
    <div style={{ paddingBottom: 8 }}>
      {events.map((ev, i) => {
        const relMs = ev.ms - baseMs
        const source = ev.source_id || null

        return (
          <div
            key={i}
            style={{
              borderBottom: '1px solid var(--color-border)',
              fontFamily: 'ui-monospace, Menlo, Consolas, monospace',
              fontSize: 11,
              padding: '3px 0',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 14px' }}>
              <span style={{ color: 'var(--color-muted)', minWidth: 46, flexShrink: 0, fontSize: 10 }}>+{relMs}ms</span>
              <span style={{ color: eventColor(ev.type), fontWeight: 600 }}>{ev.type}</span>
              {source && (
                <span
                  style={{
                    color: 'var(--color-muted)',
                    fontSize: 10,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {source}
                </span>
              )}
            </div>
            {ev.diffs.map((d, j) => (
              <Diff key={j} d={d} />
            ))}
          </div>
        )
      })}
    </div>
  )
}

function Diff({ d }: { d: TraceDiff }) {
  const sym = d.kind === 'ADDED' || d.kind === 'added' ? '+' : d.kind === 'REMOVED' || d.kind === 'removed' ? '−' : '~'
  const color = sym === '+' ? 'var(--color-pass)' : sym === '−' ? 'var(--color-fail)' : 'var(--color-warn)'

  // Verbose diffs carry the node; lightweight diffs carry flat text/visible.
  const isVerbose = d.node !== undefined
  const node = isVerbose ? d.node : null
  const txt = node ? (node.text ?? node.content_desc ?? '') : !isVerbose ? d.text : ''

  return (
    <div style={{ display: 'flex', gap: 6, alignItems: 'center', padding: '1px 12px 1px 24px', overflowX: 'auto' }}>
      <span style={{ color, fontWeight: 700, width: 10, flexShrink: 0, fontSize: 11 }}>{sym}</span>
      <span style={{ color: 'var(--color-muted)', fontSize: 10, flexShrink: 0 }}>{d.key}</span>
      {txt ? (
        <span style={{ color: 'var(--color-text)', fontSize: 10, whiteSpace: 'nowrap', flexShrink: 0 }}>"{txt}"</span>
      ) : null}
      {node && (
        <span style={{ display: 'flex', gap: 3, marginLeft: 2, flexShrink: 0 }}>
          <Pill on={node.visible} label="vis" />
          <Pill on={node.enabled} label="ena" />
          {node.clickable != null && <Pill on={node.clickable} label="clk" />}
        </span>
      )}
    </div>
  )
}

function Pill({ on, label }: { on: boolean | undefined; label: string }) {
  if (on == null) return null
  return (
    <span
      style={{
        padding: '0 3px',
        borderRadius: 2,
        fontSize: 9,
        fontWeight: 600,
        background: tint(on ? 'var(--color-pass)' : 'var(--color-fail)', 15),
        color: on ? 'var(--color-pass)' : 'var(--color-fail)',
      }}
    >
      {label}
    </span>
  )
}

// ── Action panel ─────────────────────────────────────────────────────────────

const SCROLL_ICONS: Record<string, string> = { up: '↑', down: '↓', left: '←', right: '→' }

function ActionPanel({
  selectedNodeId,
  onAction,
  includeGoBack,
}: {
  selectedNodeId: string | null
  onAction: (action: ActionRequest) => void
  includeGoBack?: boolean
}) {
  const [typeText, setTypeText] = useState('')
  const [lastError, setLastError] = useState<string | null>(null)
  const hasNode = !!selectedNodeId

  function exec(action: ActionRequest) {
    setLastError(null)
    try {
      onAction(action)
    } catch (e) {
      setLastError(String(e))
    }
  }

  function submitType() {
    if (!typeText.trim()) return
    exec({ kind: 'type', text: typeText })
    setTypeText('')
  }

  return (
    <div style={{ paddingBottom: 6 }}>
      <div style={{ display: 'flex', gap: 6, padding: '8px 14px 4px' }}>
        <Btn accent disabled={!hasNode} onClick={() => exec({ kind: 'tap', nodeId: selectedNodeId! })}>
          Tap
        </Btn>
        <Btn disabled={!hasNode} onClick={() => exec({ kind: 'longPress', nodeId: selectedNodeId! })}>
          Long press
        </Btn>
        {includeGoBack && (
          <Btn disabled={false} onClick={() => exec({ kind: 'goBack' })}>
            ← Back
          </Btn>
        )}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '4px 14px' }}>
        <span style={{ fontSize: 11, color: 'var(--color-muted)', minWidth: 36 }}>scroll</span>
        {(['up', 'down', 'left', 'right'] as const).map((dir) => (
          <Btn
            key={dir}
            disabled={!hasNode}
            square
            onClick={() => exec({ kind: 'scroll', nodeId: selectedNodeId!, direction: dir })}
          >
            {SCROLL_ICONS[dir]}
          </Btn>
        ))}
      </div>

      <div style={{ display: 'flex', gap: 6, padding: '4px 14px 6px' }}>
        <input
          value={typeText}
          onChange={(e) => setTypeText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submitType()
          }}
          placeholder="Type text…"
          className="t-input"
          style={{ flex: 1, minWidth: 0 }}
        />
        <Btn disabled={!typeText.trim()} onClick={submitType}>
          ↵
        </Btn>
      </div>

      {lastError && (
        <div style={{ padding: '2px 14px 6px', fontSize: 11, color: 'var(--color-fail)' }}>{lastError}</div>
      )}
    </div>
  )
}

function Btn({
  children,
  disabled,
  square,
  accent,
  onClick,
}: {
  children: React.ReactNode
  disabled?: boolean
  square?: boolean
  accent?: boolean
  onClick: () => void
}) {
  return (
    <Button variant={accent ? 'primary' : undefined} icon={square} disabled={disabled} onClick={onClick}>
      {children}
    </Button>
  )
}

// ── Shared primitives ─────────────────────────────────────────────────────────

function PanelHeader({ children }: { children: React.ReactNode }) {
  return (
    <div
      style={{
        height: 41,
        display: 'flex',
        alignItems: 'center',
        padding: '0 16px',
        fontSize: 13,
        fontWeight: 600,
        color: 'var(--color-text-strong)',
        flexShrink: 0,
        borderBottom: '1px solid var(--color-border)',
      }}
    >
      {children}
    </div>
  )
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <div
      style={{
        padding: '14px 16px 6px',
        fontSize: 11,
        fontWeight: 600,
        textTransform: 'uppercase',
        letterSpacing: '.06em',
        color: 'var(--color-muted)',
      }}
    >
      {children}
    </div>
  )
}

function EmptyState({ children }: { children: React.ReactNode }) {
  return <div style={{ padding: '14px 16px', fontSize: 12, color: 'var(--color-muted)' }}>{children}</div>
}
