import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import type { TraceAdapter, TraceMeta } from '../core/adapter'
import type { Step } from '../types'
import Timeline from './Timeline'
import StepList from './StepList'
import DetailPanel from './DetailPanel'
import Inspector from './Inspector'
import Playback from './Playback'
import DiagnosticsTimeline from './DiagnosticsTimeline'
import NetworkPanel, { type NetworkRow } from './NetworkPanel'
import ResizablePanel from './ResizablePanel'
import { Stat, StatusBadge } from './ui'
import type { DiagnosticsBundle } from '../diag-types'

type Props = { adapter: TraceAdapter }

const NETWORK_OPEN_KEY = 'tetrip.trace.networkOpen'

/** The trace's requests in the order they started; each row's id is its step's index. */
function networkRows(steps: Step[]): NetworkRow[] {
  const rows: NetworkRow[] = []
  for (const step of steps) {
    if (step.type !== 'net') continue
    const { ms, kind: _kind, at: _at, ...entry } = step.entry
    rows.push({ ...entry, id: step.index, at: ms })
  }
  return rows.sort((a, b) => a.at - b.at)
}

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
  const [networkOpen, setNetworkOpen] = useState(() => localStorage.getItem(NETWORK_OPEN_KEY) === '1')
  const network = useMemo(() => networkRows(steps), [steps])

  const toggleNetwork = () => {
    setNetworkOpen((open) => {
      if (open) localStorage.removeItem(NETWORK_OPEN_KEY)
      else localStorage.setItem(NETWORK_OPEN_KEY, '1')
      return !open
    })
  }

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

  // Sticky last-known screenshot for steps without one
  let lastSsUrl: string | null = null
  for (let i = 0; i <= selected; i++) {
    if (steps[i]?.ssUrl) lastSsUrl = steps[i]!.ssUrl
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
      {/* Header */}
      <div
        style={{
          padding: '18px 24px 10px',
          background: 'var(--color-bg)',
          borderBottom: '1px solid var(--color-border)',
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 16, marginBottom: 12 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h1
              title={meta?.test}
              style={{
                fontWeight: 600,
                fontSize: 20,
                lineHeight: 1.3,
                letterSpacing: '-.01em',
                color: 'var(--color-text-strong)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {meta?.test ?? '-'}
            </h1>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
              {meta?.status && <StatusBadge status={meta.status} />}
              {(meta?.retries ?? 0) > 0 && (
                <span style={{ fontSize: 12, color: 'var(--color-muted)' }}>
                  passed after {meta!.retries} retr{meta!.retries === 1 ? 'y' : 'ies'}
                </span>
              )}
            </div>
          </div>
          {meta?.duration != null && <Stat label="Duration" value={`${(meta.duration / 1000).toFixed(2)}s`} />}
        </div>

        {/* Hero timeline */}
        <Timeline steps={steps} selected={selected} totalMs={totalMs} onSelect={handleSelect} />

        {/* Diagnostics swimlanes - only when the run wrote diagnostics.jsonl */}
        {diagnostics && diagnostics.events.length > 0 && (
          <DiagnosticsTimeline bundle={diagnostics} totalMs={totalMs} cursorMs={curStep?.entry.ms} />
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
          network={{ count: network.length, open: networkOpen, toggle: toggleNetwork }}
        />
      </div>

      {/* Network panel - opened from the inspector's Network tab, resized by its top edge */}
      {networkOpen && (
        <ResizablePanel
          storageKey="tetrip.trace.networkHeight"
          defaultHeight={() => window.innerHeight * 0.38}
          reserve={240}
        >
          <NetworkPanel
            entries={network}
            empty="No requests recorded in this test."
            selectedId={curStep?.type === 'net' ? curStep.index : null}
            onSelect={handleSelect}
            onClose={toggleNetwork}
            timeline={{ totalMs, cursorMs: curStep?.entry.ms }}
          />
        </ResizablePanel>
      )}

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
