import { useState, useEffect, useCallback, useRef } from 'react'
import type { TraceAdapter, TraceMeta } from '../core/adapter'
import type { Step } from '../types'
import Timeline from './Timeline'
import StepList from './StepList'
import DetailPanel from './DetailPanel'
import Inspector from './Inspector'
import Playback from './Playback'
import DiagnosticsTimeline from './DiagnosticsTimeline'
import type { DiagnosticsBundle } from '../diag-types'

type Props = { adapter: TraceAdapter }

export default function TraceViewer({ adapter }: Props) {
  const [steps, setSteps] = useState<Step[]>([])
  const [meta, setMeta] = useState<TraceMeta | null>(null)
  const [diagnostics, setDiagnostics] = useState<DiagnosticsBundle | null>(null)
  const [selected, setSelected] = useState(0)
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [error, setError] = useState<string | null>(null)
  const playTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    adapter
      .load()
      .then(() => {
        setMeta(adapter.getMeta())
        setSteps(adapter.getSteps())
        setDiagnostics(adapter.getDiagnostics?.() ?? null)
        setSelected(0)
      })
      .catch((e) => setError((e as Error).message))
  }, [adapter])

  // Keyboard navigation
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault()
        stopPlay()
        setSelected((s) => Math.min(steps.length - 1, s + 1))
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        e.preventDefault()
        stopPlay()
        setSelected((s) => Math.max(0, s - 1))
      } else if (e.key === ' ') {
        e.preventDefault()
        setPlaying((p) => !p)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [steps.length])

  // Playback engine
  useEffect(() => {
    if (!playing) {
      clearTimeout(playTimer.current ?? undefined)
      return
    }
    if (selected >= steps.length - 1) {
      setPlaying(false)
      return
    }

    const gap = (steps[selected + 1]?.entry.ms ?? 0) - (steps[selected]?.entry.ms ?? 0)
    const delay = Math.min(1200, Math.max(80, gap)) / speed
    playTimer.current = setTimeout(() => setSelected((s) => s + 1), delay)
    return () => clearTimeout(playTimer.current ?? undefined)
  }, [playing, selected, speed, steps])

  const stopPlay = useCallback(() => {
    setPlaying(false)
    clearTimeout(playTimer.current ?? undefined)
  }, [])

  const handleSelect = useCallback(
    (i: number) => {
      stopPlay()
      setSelected(i)
    },
    [stopPlay]
  )

  if (error) {
    return (
      <div
        style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--color-fail)' }}
      >
        {error}
      </div>
    )
  }

  const totalMs = steps[steps.length - 1]?.entry.ms ?? 0
  const curStep = steps[selected] ?? null
  const isFail = meta?.status === 'fail'

  // Sticky last-known screenshot for steps without one
  let lastSsUrl: string | null = null
  for (let i = 0; i <= selected; i++) {
    if (steps[i]?.ssUrl) lastSsUrl = steps[i]!.ssUrl
  }

  const statusColor = isFail
    ? 'var(--color-fail)'
    : meta?.status === 'pass'
      ? 'var(--color-pass)'
      : 'var(--color-muted)'

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
      {/* Header */}
      <div
        style={{
          padding: '12px 16px 0',
          background: 'linear-gradient(180deg, rgba(37,37,38,.95) 0%, transparent 100%)',
          flexShrink: 0,
        }}
      >
        <div style={{ marginBottom: 10 }}>
          <span
            style={{
              fontWeight: 600,
              fontSize: 14,
              display: 'block',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {meta?.test ?? '-'}
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
            {meta?.status && (
              <span
                style={{
                  padding: '2px 7px',
                  borderRadius: 3,
                  fontSize: 11,
                  fontWeight: 700,
                  letterSpacing: '.05em',
                  background: `${statusColor}25`,
                  color: statusColor,
                  border: `1px solid ${statusColor}50`,
                }}
              >
                {meta.status.toUpperCase()}
              </span>
            )}
            {meta?.duration != null && (
              <span style={{ color: 'var(--color-text)', fontSize: 12, fontFamily: 'monospace', fontWeight: 500 }}>
                {(meta.duration / 1000).toFixed(2)}s
              </span>
            )}
            {(meta?.retries ?? 0) > 0 && (
              <span
                style={{
                  background: 'rgba(55,148,255,.15)',
                  color: 'var(--color-accent)',
                  padding: '1px 6px',
                  borderRadius: 3,
                  fontSize: 11,
                }}
              >
                ↺{meta!.retries}
              </span>
            )}
          </div>
        </div>

        {/* Hero timeline */}
        <Timeline steps={steps} selected={selected} totalMs={totalMs} onSelect={handleSelect} />

        {/* Diagnostics swimlanes - only when the run wrote diagnostics.jsonl */}
        {diagnostics && diagnostics.events.length > 0 && (
          <DiagnosticsTimeline
            bundle={diagnostics}
            totalMs={totalMs}
            cursorMs={curStep?.entry.ms}
          />
        )}
      </div>

      {/* Step list + detail + inspector */}
      <div style={{ flex: 1, display: 'flex', overflow: 'hidden' }}>
        <StepList steps={steps} selected={selected} onSelect={handleSelect} />
        <DetailPanel
          step={curStep}
          lastSsUrl={lastSsUrl}
          nodes={curStep ? adapter.getNodes(selected) : []}
          selectedNodeId={selectedNodeId}
          onSelectNode={setSelectedNodeId}
          hoveredNodeId={hoveredNodeId}
          onHoverNode={setHoveredNodeId}
        />
        <Inspector
          nodes={curStep ? adapter.getNodes(selected) : []}
          selectedNodeId={selectedNodeId}
          onSelectNode={setSelectedNodeId}
          events={curStep?.events ?? []}
          hoveredNodeId={hoveredNodeId}
          onHoverNode={setHoveredNodeId}
        />
      </div>

      {/* Playback bar */}
      <Playback
        stepCount={steps.length}
        selected={selected}
        playing={playing}
        speed={speed}
        onScrub={handleSelect}
        onPlay={() => {
          if (selected >= steps.length - 1) setSelected(0)
          setPlaying(true)
        }}
        onPause={() => setPlaying(false)}
        onSpeed={setSpeed}
        currentMs={curStep?.entry.ms ?? 0}
      />
    </div>
  )
}
