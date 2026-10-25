import { useEffect, useRef } from 'react'
import type { Step, StepType } from '../types'
import { actionLabel } from '../api'

const ICON: Record<StepType, string> = {
  action: '▶',
  nav: '→',
  perm: '!',
  system: '⚙',
  net: '⇅',
  failure: '✕',
}
const ICON_COLOR: Record<StepType, string> = {
  action: '#3794ff',
  nav: '#4ec9b0',
  perm: '#dcdcaa',
  system: '#c586c0',
  net: '#9cdcfe',
  failure: '#f48771',
}

type Props = {
  steps: Step[]
  selected: number
  onSelect: (i: number) => void
}

export default function StepList({ steps, selected, onSelect }: Props) {
  const listRef = useRef<HTMLDivElement>(null)
  const activeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  return (
    <div
      ref={listRef}
      style={{
        width: 240,
        flexShrink: 0,
        display: 'flex',
        flexDirection: 'column',
        borderRight: '1px solid var(--color-border)',
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          padding: '5px 12px 4px',
          flexShrink: 0,
          borderBottom: '1px solid var(--color-border)',
          display: 'flex',
          alignItems: 'baseline',
          gap: 6,
        }}
      >
        <span
          style={{
            fontSize: 10,
            fontWeight: 700,
            textTransform: 'uppercase',
            letterSpacing: '.08em',
            color: 'var(--color-muted)',
          }}
        >
          Steps
        </span>
        <span style={{ fontSize: 10, color: 'var(--color-muted)' }}>{steps.length}</span>
      </div>
      <div style={{ flex: 1, overflowY: 'auto' }}>
        {steps.map((step, i) => {
          const isActive = i === selected
          const color = ICON_COLOR[step.type]
          const title = stepTitle(step)
          const meta = stepMeta(step)

          return (
            <button
              key={i}
              ref={isActive ? activeRef : undefined}
              onClick={() => onSelect(i)}
              style={{
                width: '100%',
                textAlign: 'left',
                padding: '7px 12px',
                background: isActive ? 'rgba(55,148,255,0.18)' : 'transparent',
                borderLeft: isActive ? `2px solid ${color}` : '2px solid transparent',
                borderTop: 'none',
                borderRight: 'none',
                borderBottom: '1px solid var(--color-border)',
                cursor: 'pointer',
                color: 'inherit',
                display: 'flex',
                alignItems: 'flex-start',
                gap: 8,
              }}
            >
              <span
                style={{
                  width: 16,
                  height: 16,
                  borderRadius: '50%',
                  flexShrink: 0,
                  marginTop: 1,
                  background: `${color}20`,
                  color,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 8,
                  fontWeight: 700,
                }}
              >
                {ICON[step.type]}
              </span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <div
                  style={{
                    fontSize: 12,
                    fontWeight: 500,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    color: isActive ? 'var(--color-accent)' : 'var(--color-text)',
                  }}
                >
                  {title}
                </div>
                {meta && (
                  <div
                    style={{
                      fontSize: 10,
                      marginTop: 1,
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
              <span style={{ fontSize: 10, color: 'var(--color-muted)', whiteSpace: 'nowrap', marginTop: 1 }}>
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
  if (step.type === 'net') return `${step.entry.method} ${step.entry.path}`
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

function networkOutcome(e: { status?: number; matched: boolean; failure?: string }): string {
  if (e.failure) return e.failure
  return e.matched ? String(e.status ?? '') : `${e.status ?? ''} no route`
}
