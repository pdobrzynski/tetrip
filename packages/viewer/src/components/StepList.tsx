import { useEffect, useRef, useState } from 'react'
import type { NetworkTraceEntry, Step, StepType } from '../types'
import { actionLabel, formatBytes, networkLabel } from '../api'
import { STEP_COLOR, tint } from './ui'

const ICON: Record<StepType, string> = {
  action: '▶',
  nav: '→',
  perm: '!',
  system: '⚙',
  net: '⇅',
  failure: '✕',
}

type Props = {
  steps: Step[]
  selected: number
  onSelect: (i: number) => void
}

/** Which steps the list shows. Hidden steps keep their index, so selection is unaffected. */
type Filter = 'all' | 'no-other-apps' | 'no-passthrough' | 'network' | 'test-requests'

function shown(step: Step, filter: Filter): boolean {
  if (filter === 'network') return step.type === 'net'
  if (filter === 'test-requests') return step.type === 'net' && step.entry.traffic === 'test'
  if (filter === 'no-passthrough') return !(step.type === 'net' && step.entry.traffic === 'passthrough')
  if (filter === 'no-other-apps') return !(step.type === 'net' && step.entry.otherApp)
  return true
}

export default function StepList({ steps, selected, onSelect }: Props) {
  const activeRef = useRef<HTMLButtonElement>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const hasNetwork = steps.some((s) => s.type === 'net')

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  return (
    <div
      style={{
        width: 272,
        flexShrink: 0,
        display: 'flex',
        flexDirection: 'column',
        borderRight: '1px solid var(--color-border)',
        background: 'var(--color-surface)',
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          height: 41,
          padding: '0 10px 0 16px',
          flexShrink: 0,
          borderBottom: '1px solid var(--color-border)',
          display: 'flex',
          alignItems: 'center',
          gap: 6,
        }}
      >
        <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-strong)' }}>Steps</span>
        <span style={{ fontSize: 12, color: 'var(--color-muted)' }}>{steps.length}</span>
        {hasNetwork && (
          <select
            className="t-select"
            value={filter}
            onChange={(e) => setFilter(e.target.value as Filter)}
            title="Filter steps"
            style={{ marginLeft: 'auto', height: 26, fontSize: 11 }}
          >
            <option value="all">All steps</option>
            <option value="no-other-apps">Hide other apps</option>
            <option value="no-passthrough">Hide passthrough</option>
            <option value="network">Network only</option>
            <option value="test-requests">Test requests only</option>
          </select>
        )}
      </div>
      <div style={{ flex: 1, overflowY: 'auto', padding: '6px 8px' }}>
        {steps.map((step, i) => {
          if (!shown(step, filter)) return null
          const isActive = i === selected
          const color = STEP_COLOR[step.type]
          const title = stepTitle(step)
          const meta = stepMeta(step)

          return (
            <button
              key={i}
              ref={isActive ? activeRef : undefined}
              className="t-row"
              data-active={isActive}
              onClick={() => onSelect(i)}
              title={title}
              style={{
                width: '100%',
                textAlign: 'left',
                padding: '8px 10px',
                margin: '1px 0',
                border: 'none',
                borderRadius: 8,
                color: 'inherit',
                display: 'flex',
                alignItems: 'flex-start',
                gap: 10,
              }}
            >
              <span
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: 6,
                  flexShrink: 0,
                  background: tint(color, 14),
                  color,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 10,
                  fontWeight: 700,
                }}
              >
                {ICON[step.type]}
              </span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <div
                  style={{
                    fontSize: 13,
                    fontWeight: isActive ? 600 : 500,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    color: isActive ? 'var(--color-text-strong)' : 'var(--color-text)',
                  }}
                >
                  {title}
                </div>
                {meta && (
                  <div
                    style={{
                      fontSize: 11,
                      marginTop: 2,
                      color:
                        meta === 'pass'
                          ? 'var(--color-pass)'
                          : meta === 'fail'
                            ? 'var(--color-fail)'
                            : 'var(--color-muted)',
                    }}
                  >
                    {meta}
                  </div>
                )}
              </span>
              <span
                style={{
                  fontSize: 11,
                  color: 'var(--color-muted)',
                  whiteSpace: 'nowrap',
                  marginTop: 3,
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {step.entry.ms}ms
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

function stepTitle(step: Step): string {
  if (step.type === 'action') return actionLabel(step.entry)
  if (step.type === 'nav') {
    const from = String(step.entry.fromLabel ?? step.entry.from)
    const to = String(step.entry.toLabel ?? step.entry.to)
    return `${from} → ${to}`
  }
  if (step.type === 'perm') return String(step.entry.permission)
  if (step.type === 'system') return step.entry.detail ? `${step.entry.action} ${step.entry.detail}` : step.entry.action
  if (step.type === 'net') return networkLabel(step.entry)
  return 'Failure screenshot'
}

function stepMeta(step: Step): string {
  if (step.type === 'action' && (step.entry.action === 'assert' || step.entry.action === 'visualAssert'))
    return String(step.entry.result ?? '')
  if (step.type === 'action' && step.events.length)
    return `${step.events.length} event${step.events.length > 1 ? 's' : ''}`
  if (step.type === 'nav') return 'navigation'
  if (step.type === 'perm') return 'permission'
  if (step.type === 'system') return 'device'
  if (step.type === 'net') return networkOutcome(step.entry)
  return ''
}

function networkOutcome(e: NetworkTraceEntry): string {
  if (e.failure === 'untrusted') return 'certificate rejected'
  const parts = [
    e.failure ?? (e.matched ? String(e.status ?? '') : `${e.status ?? ''} no route`),
    e.traffic && e.traffic !== 'mocked' ? e.traffic : '',
    e.otherApp ? e.app : '',
    e.bytes !== undefined ? formatBytes(e.bytes) : '',
  ]
  return parts.filter(Boolean).join(' · ')
}
