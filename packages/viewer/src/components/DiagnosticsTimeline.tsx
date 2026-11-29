import { useMemo, useState } from 'react'
import type { DiagnosticsBundle, DiagnosticEventWithMs } from '../diag-types'

type Props = {
  bundle: DiagnosticsBundle
  /** Total trace duration in ms - drives the x-axis. */
  totalMs: number
  /** Optional ms-axis cursor (driven by the parent's selected step). */
  cursorMs?: number
}

// Swimlane palette - theme variables, so each lane reads in light and dark.
const LANE_COLOR: Record<string, string> = {
  action: 'var(--color-accent)',
  a11y: 'var(--color-purple)',
  tree: 'var(--color-warn)',
  wait: 'var(--color-pass)',
  locator: 'var(--color-accent-warm)',
  batch: 'var(--color-fail)',
}

// Lane name → category number sets (matches DiagCategory in diag-types).
// Locator + Batch share a lane because individually they're sparse; collapsing
// keeps the timeline compact without losing detail (color still distinguishes).
const LANE_CATEGORIES: Array<{ id: string; label: string; cats: number[] }> = [
  { id: 'action', label: 'Actions', cats: [0] },
  { id: 'a11y', label: 'A11y', cats: [1] },
  { id: 'tree', label: 'Tree', cats: [2] },
  { id: 'wait', label: 'Waits', cats: [3] },
  { id: 'locator', label: 'Locator', cats: [4] },
  { id: 'batch', label: 'Batch', cats: [5] },
]

const LANE_HEIGHT = 22
const LANE_GAP = 4
const LEFT_LABEL_W = 64
const MARKER_R = 3

/**
 * Renders a stacked set of horizontal lanes, one per diagnostic category.
 * Each event is a dot; started/finished and started/resolved pairs are joined
 * by a thin line so the viewer can see "how long did wait w12 hang for" at a
 * glance.
 *
 * Hovering a dot shows a tooltip with the payload; clicking selects it and
 * highlights its correlation partner (if any) by id.
 */
export default function DiagnosticsTimeline({ bundle, totalMs, cursorMs }: Props) {
  const safe = totalMs || 1
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [hoveredKey, setHoveredKey] = useState<string | null>(null)

  // Build per-lane event lists and pairings once per bundle.
  const { laneEvents, pairById } = useMemo(() => groupAndPair(bundle.events), [bundle.events])

  const selected = selectedKey ? bundle.events.find((e) => e._key === selectedKey) : null
  const pairKey = selected ? siblingKey(selected, pairById) : null
  const hovered = hoveredKey ? bundle.events.find((e) => e._key === hoveredKey) : null

  const totalHeight = LANE_CATEGORIES.length * (LANE_HEIGHT + LANE_GAP)

  return (
    <div style={{ padding: '10px 0 4px', marginTop: 8, borderTop: '1px solid var(--color-border)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        <span
          style={{
            fontSize: 11,
            fontWeight: 600,
            color: 'var(--color-muted)',
            letterSpacing: '.06em',
            textTransform: 'uppercase',
          }}
        >
          Diagnostics
        </span>
        <span style={{ fontSize: 11, color: 'var(--color-muted)' }}>
          {bundle.events.length} events · daemon offset {bundle.header.daemonMonoOffsetNs ?? 'unknown'}ns
        </span>
      </div>

      <svg width="100%" height={totalHeight + 14} style={{ display: 'block', overflow: 'visible' }}>
        {/* Lane backgrounds + labels */}
        {LANE_CATEGORIES.map((lane, li) => {
          const y = li * (LANE_HEIGHT + LANE_GAP)
          return (
            <g key={lane.id}>
              <rect
                x={LEFT_LABEL_W}
                y={y}
                width={`calc(100% - ${LEFT_LABEL_W}px)`}
                height={LANE_HEIGHT}
                rx={6}
                style={{ fill: 'var(--color-track)' }}
              />
              <text
                x={LEFT_LABEL_W - 8}
                y={y + LANE_HEIGHT / 2 + 3}
                textAnchor="end"
                fontSize="10"
                style={{ fill: LANE_COLOR[lane.id], letterSpacing: '.04em', fontWeight: 500 }}
              >
                {lane.label}
              </text>
            </g>
          )
        })}

        {/* Cursor needle (current step) */}
        {cursorMs !== undefined && cursorMs >= 0 && (
          <line
            x1={`calc(${LEFT_LABEL_W}px + ${(cursorMs / safe) * 100}% * (1 - ${LEFT_LABEL_W}px / 100%))`}
            x2={`calc(${LEFT_LABEL_W}px + ${(cursorMs / safe) * 100}% * (1 - ${LEFT_LABEL_W}px / 100%))`}
            y1={0}
            y2={totalHeight}
            strokeWidth="1"
            strokeDasharray="3 3"
            style={{ stroke: 'var(--color-text-strong)', opacity: 0.5 }}
          />
        )}

        {/* Correlation lines for pairs (started → finished/resolved). Drawn
            before markers so dots sit on top. We only emit lines for pairs
            where both endpoints exist - orphans stay as standalone dots so
            the viewer can spot a wait that never resolved. */}
        {LANE_CATEGORIES.map((lane, li) => {
          const y = li * (LANE_HEIGHT + LANE_GAP) + LANE_HEIGHT / 2
          const events = laneEvents.get(lane.id) ?? []
          return (
            <g key={`pairs-${lane.id}`}>
              {events.map((e) => {
                const partner = siblingFor(e, pairById)
                if (!partner) return null
                // Only render once per pair - draw from the earlier event.
                if (e.ms > partner.ms) return null
                const x1 = pctX(e.ms, safe)
                const x2 = pctX(partner.ms, safe)
                const isSelected =
                  selectedKey === e._key ||
                  selectedKey === partner._key ||
                  hoveredKey === e._key ||
                  hoveredKey === partner._key
                return (
                  <line
                    key={`pair-${e._key}`}
                    x1={x1}
                    x2={x2}
                    y1={y}
                    y2={y}
                    strokeWidth={isSelected ? 2 : 1}
                    style={{ stroke: LANE_COLOR[lane.id], opacity: isSelected ? 1 : 0.35 }}
                  />
                )
              })}
            </g>
          )
        })}

        {/* Event markers */}
        {LANE_CATEGORIES.map((lane, li) => {
          const y = li * (LANE_HEIGHT + LANE_GAP) + LANE_HEIGHT / 2
          const events = laneEvents.get(lane.id) ?? []
          return (
            <g key={`dots-${lane.id}`}>
              {events.map((e) => {
                const x = pctX(e.ms, safe)
                const isSelected = e._key === selectedKey || e._key === pairKey || e._key === hoveredKey
                return (
                  <circle
                    key={e._key}
                    cx={x}
                    cy={y}
                    r={isSelected ? MARKER_R + 2 : MARKER_R}
                    style={{ fill: LANE_COLOR[lane.id], opacity: isSelected ? 1 : 0.75, cursor: 'pointer' }}
                    onMouseEnter={() => setHoveredKey(e._key)}
                    onMouseLeave={() => setHoveredKey(null)}
                    onClick={() => setSelectedKey(e._key === selectedKey ? null : e._key)}
                  >
                    <title>{formatTooltip(e)}</title>
                  </circle>
                )
              })}
            </g>
          )
        })}

        {/* Time axis labels */}
        <text x={LEFT_LABEL_W} y={totalHeight + 12} fontSize="10" style={{ fill: 'var(--color-muted)' }}>
          0ms
        </text>
        <text x="100%" y={totalHeight + 12} textAnchor="end" fontSize="10" style={{ fill: 'var(--color-muted)' }}>
          {totalMs}ms
        </text>
      </svg>

      {/* Selected event detail. Falls back to hover when nothing is pinned. */}
      <EventDetail event={selected ?? hovered} pair={pairKey ? bundle.events.find((e) => e._key === pairKey) : null} />
    </div>
  )
}

// ── helpers ──────────────────────────────────────────────────────────────────

function pctX(ms: number, totalMs: number): string {
  const pct = Math.max(0, Math.min(1, ms / totalMs))
  return `calc(${LEFT_LABEL_W}px + (100% - ${LEFT_LABEL_W}px) * ${pct})`
}

/** Returns the same-id sibling (started↔finished or started↔resolved). */
function siblingFor(
  e: DiagnosticEventWithMs,
  pairById: Map<string, [DiagnosticEventWithMs, DiagnosticEventWithMs?]>
): DiagnosticEventWithMs | null {
  const id =
    e.action_started?.action_id ??
    e.action_finished?.action_id ??
    e.wait_started?.wait_id ??
    e.wait_resolved?.wait_id ??
    null
  if (!id) return null
  const pair = pairById.get(id)
  if (!pair) return null
  return pair[0]._key === e._key ? (pair[1] ?? null) : pair[0]
}

function siblingKey(
  e: DiagnosticEventWithMs,
  pairById: Map<string, [DiagnosticEventWithMs, DiagnosticEventWithMs?]>
): string | null {
  return siblingFor(e, pairById)?._key ?? null
}

function groupAndPair(events: DiagnosticEventWithMs[]): {
  laneEvents: Map<string, DiagnosticEventWithMs[]>
  pairById: Map<string, [DiagnosticEventWithMs, DiagnosticEventWithMs?]>
} {
  const laneEvents = new Map<string, DiagnosticEventWithMs[]>()
  for (const lane of LANE_CATEGORIES) laneEvents.set(lane.id, [])

  const pairById = new Map<string, [DiagnosticEventWithMs, DiagnosticEventWithMs?]>()

  for (const e of events) {
    // Lane assignment
    const lane = LANE_CATEGORIES.find((l) => l.cats.includes(e.category))
    if (lane) laneEvents.get(lane.id)!.push(e)

    // Pairing
    const startId = e.action_started?.action_id ?? e.wait_started?.wait_id
    const endId = e.action_finished?.action_id ?? e.wait_resolved?.wait_id
    if (startId) {
      const existing = pairById.get(startId)
      if (existing) existing[0] = e
      else pairById.set(startId, [e, undefined])
    } else if (endId) {
      const existing = pairById.get(endId)
      if (existing) existing[1] = e
      // Orphan finished without a started - record as [self, undefined] so
      // the detail panel can still find it; we'll only draw a line if both
      // halves exist.
      else pairById.set(endId, [e, undefined])
    }
  }

  return { laneEvents, pairById }
}

function formatTooltip(e: DiagnosticEventWithMs): string {
  const t = `${e.ms.toFixed(1)}ms · ${e.source}`
  if (e.action_started)
    return `${t} · action_started ${e.action_started.kind} → ${e.action_started.target || '(no target)'}`
  if (e.action_finished)
    return `${t} · action_finished success=${e.action_finished.success} ${(e.action_finished.duration_ns / 1e6).toFixed(1)}ms`
  if (e.a11y_received) return `${t} · a11y type=${e.a11y_received.event_type} ${e.a11y_received.class_name}`
  if (e.tree_invalidated) return `${t} · tree_invalidated reason=${e.tree_invalidated.reason}`
  if (e.diff_produced) {
    const d = e.diff_produced
    return `${t} · diff +${d.added_count}/-${d.removed_count}/~${d.changed_count} (${d.node_count} nodes, ${(d.duration_ns / 1e6).toFixed(1)}ms)`
  }
  if (e.wait_started) return `${t} · wait_started ${e.wait_started.kind} → ${e.wait_started.target || '(no target)'}`
  if (e.wait_resolved)
    return `${t} · wait_resolved ${e.wait_resolved.reason} (${(e.wait_resolved.duration_ns / 1e6).toFixed(1)}ms)`
  if (e.locator_resolved)
    return `${t} · locator_resolved matched=${e.locator_resolved.matched} ${e.locator_resolved.query}`
  if (e.batch_step) return `${t} · batch ${e.batch_step.batch_id}[${e.batch_step.index}] ${e.batch_step.kind}`
  return t
}

function EventDetail({
  event,
  pair,
}: {
  event: DiagnosticEventWithMs | null | undefined
  pair: DiagnosticEventWithMs | null | undefined
}) {
  if (!event) {
    return (
      <div style={{ fontSize: 11, color: 'var(--color-muted)', padding: '6px 0 0 64px', minHeight: 18 }}>
        Hover or click a marker to inspect.
      </div>
    )
  }

  return (
    <div style={{ fontSize: 11, padding: '6px 0 0 64px', display: 'flex', gap: 20, alignItems: 'flex-start' }}>
      <div>
        <span style={{ color: 'var(--color-muted)' }}>selected · </span>
        <span style={{ fontFamily: 'monospace' }}>{formatTooltip(event)}</span>
      </div>
      {pair && (
        <div>
          <span style={{ color: 'var(--color-muted)' }}>paired · </span>
          <span style={{ fontFamily: 'monospace' }}>{formatTooltip(pair)}</span>
          <span style={{ color: 'var(--color-muted)', marginLeft: 8 }}>
            (Δ {Math.abs(pair.ms - event.ms).toFixed(1)}ms)
          </span>
        </div>
      )}
    </div>
  )
}
