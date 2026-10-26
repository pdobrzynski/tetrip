import type { Step, StepType } from '../types'
import { actionLabel, networkLabel } from '../api'

const TYPE_COLOR: Record<StepType, string> = {
  action: '#60a5fa',
  nav: '#34d399',
  perm: '#fbbf24',
  system: '#c084fc',
  net: '#7dd3fc',
  failure: '#f87171',
}

type Props = {
  steps: Step[]
  selected: number
  totalMs: number
  onSelect: (i: number) => void
}

export default function Timeline({ steps, selected, totalMs, onSelect }: Props) {
  if (!steps.length) return null
  const safe = totalMs || 1

  return (
    <div style={{ padding: '0 16px 12px' }}>
      <svg width="100%" height="40" style={{ display: 'block', cursor: 'pointer', overflow: 'visible' }}>
        <defs>
          <filter id="glow-accent" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="3" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <filter id="glow-fail" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="3" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Background track */}
        <rect x="0" y="14" width="100%" height="12" rx="3" fill="rgba(255,255,255,0.05)" />

        {/* Step segments */}
        {steps.map((step, i) => {
          const next = steps[i + 1]
          const durMs = next ? next.entry.ms - step.entry.ms : safe - step.entry.ms
          const x = (step.entry.ms / safe) * 100
          const w = Math.max(0.3, (durMs / safe) * 100)
          const color = TYPE_COLOR[step.type]
          const isActive = i === selected
          const filterId = step.type === 'failure' ? 'glow-fail' : 'glow-accent'

          return (
            <rect
              key={i}
              x={`${x}%`}
              y={14}
              width={`${w}%`}
              height={12}
              rx={2}
              fill={color}
              opacity={isActive ? 1 : 0.4}
              filter={isActive ? `url(#${filterId})` : undefined}
              style={{ transition: 'opacity .15s' }}
              onClick={() => onSelect(i)}
            >
              <title>{stepTitle(step)}</title>
            </rect>
          )
        })}

        {/* Cursor needle */}
        {(() => {
          const cur = steps[selected]
          if (!cur) return null
          const x = (cur.entry.ms / safe) * 100
          const color = TYPE_COLOR[cur.type]
          return (
            <g>
              <line
                x1={`${x}%`}
                y1="8"
                x2={`${x}%`}
                y2="32"
                stroke={color}
                strokeWidth="2"
                filter={`url(#${cur.type === 'failure' ? 'glow-fail' : 'glow-accent'})`}
              />
              <circle
                cx={`${x}%`}
                cy="20"
                r="4"
                fill={color}
                filter={`url(#${cur.type === 'failure' ? 'glow-fail' : 'glow-accent'})`}
              />
            </g>
          )
        })()}

        {/* Time labels */}
        <text x="0" y="38" fill="var(--color-muted)" fontSize="9">
          0ms
        </text>
        <text x="100%" y="38" textAnchor="end" fill="var(--color-muted)" fontSize="9">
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
