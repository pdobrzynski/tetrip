import type { Step } from '../types'
import { actionLabel, networkLabel } from '../api'
import { STEP_COLOR } from './ui'

type Props = {
  steps: Step[]
  selected: number
  totalMs: number
  onSelect: (i: number) => void
}

export default function Timeline({ steps, selected, totalMs, onSelect }: Props) {
  if (!steps.length) return null
  const safe = totalMs || 1
  const cur = steps[selected]

  return (
    <div style={{ padding: '4px 0 0' }}>
      <svg width="100%" height="40" style={{ display: 'block', cursor: 'pointer', overflow: 'visible' }}>
        {/* Background track */}
        <rect x="0" y="12" width="100%" height="14" rx="7" style={{ fill: 'var(--color-track)' }} />

        {/* Step segments */}
        {steps.map((step, i) => {
          const next = steps[i + 1]
          const durMs = next ? next.entry.ms - step.entry.ms : safe - step.entry.ms
          const x = (step.entry.ms / safe) * 100
          const w = Math.max(0.3, (durMs / safe) * 100)
          const isActive = i === selected

          return (
            <rect
              key={i}
              x={`${x}%`}
              y={14}
              width={`${w}%`}
              height={10}
              rx={3}
              style={{ fill: STEP_COLOR[step.type], opacity: isActive ? 1 : 0.32, transition: 'opacity .15s' }}
              onClick={() => onSelect(i)}
            >
              <title>{stepTitle(step)}</title>
            </rect>
          )
        })}

        {/* Cursor needle */}
        {cur && (
          <g style={{ pointerEvents: 'none' }}>
            <line
              x1={`${(cur.entry.ms / safe) * 100}%`}
              y1="6"
              x2={`${(cur.entry.ms / safe) * 100}%`}
              y2="32"
              strokeWidth="2"
              strokeLinecap="round"
              style={{ stroke: 'var(--color-text-strong)' }}
            />
            <circle
              cx={`${(cur.entry.ms / safe) * 100}%`}
              cy="19"
              r="5"
              strokeWidth="2"
              style={{ fill: STEP_COLOR[cur.type], stroke: 'var(--color-surface)' }}
            />
          </g>
        )}

        {/* Time labels */}
        <text x="0" y="40" fontSize="10" style={{ fill: 'var(--color-muted)' }}>
          0ms
        </text>
        <text x="100%" y="40" textAnchor="end" fontSize="10" style={{ fill: 'var(--color-muted)' }}>
          {totalMs}ms
        </text>
      </svg>
    </div>
  )
}

function stepTitle(step: Step): string {
  if (step.type === 'action') return actionLabel(step.entry)
  if (step.type === 'nav') return `nav: ${step.entry.from} → ${step.entry.to}`
  if (step.type === 'perm') return `permission: ${step.entry.permission}`
  if (step.type === 'system') return `device: ${step.entry.action}${step.entry.detail ? ` ${step.entry.detail}` : ''}`
  if (step.type === 'net')
    return `${networkLabel(step.entry)} ${step.entry.failure ?? step.entry.status ?? step.entry.traffic ?? ''}`
  return 'failure screenshot'
}
