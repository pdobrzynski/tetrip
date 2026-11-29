import { Button } from './ui'

type Props = {
  stepCount: number
  selected: number
  playing: boolean
  speed: number
  onScrub: (i: number) => void
  onPlay: () => void
  onPause: () => void
  onSpeed: (s: number) => void
  currentMs: number
}

export default function Playback({
  stepCount,
  selected,
  playing,
  speed,
  onScrub,
  onPlay,
  onPause,
  onSpeed,
  currentMs,
}: Props) {
  return (
    <div
      style={{
        background: 'var(--color-surface)',
        borderTop: '1px solid var(--color-border)',
        padding: '8px 16px',
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        flexShrink: 0,
      }}
    >
      <Button icon title="Previous step (←)" onClick={() => onScrub(Math.max(0, selected - 1))}>
        <Chevron left />
      </Button>
      {playing ? (
        <Button variant="primary" onClick={onPause} title="Pause (space)" style={{ minWidth: 78 }}>
          <svg width="10" height="10" viewBox="0 0 10 10" fill="currentColor">
            <rect x="1" y="1" width="3" height="8" rx="1" />
            <rect x="6" y="1" width="3" height="8" rx="1" />
          </svg>
          Pause
        </Button>
      ) : (
        <Button variant="primary" onClick={onPlay} title="Play (space)" style={{ minWidth: 78 }}>
          <svg width="10" height="10" viewBox="0 0 10 10" fill="currentColor">
            <path d="M2 1.2v7.6a.6.6 0 0 0 .9.5l6-3.8a.6.6 0 0 0 0-1L2.9.7a.6.6 0 0 0-.9.5z" />
          </svg>
          Play
        </Button>
      )}
      <Button icon title="Next step (→)" onClick={() => onScrub(Math.min(stepCount - 1, selected + 1))}>
        <Chevron />
      </Button>

      <input
        type="range"
        min={0}
        max={Math.max(0, stepCount - 1)}
        value={selected}
        onChange={(e) => onScrub(parseInt(e.target.value, 10))}
        style={{ flex: 1, margin: '0 8px', accentColor: 'var(--color-primary)', cursor: 'pointer' }}
      />

      <span
        style={{
          color: 'var(--color-muted)',
          fontSize: 12,
          minWidth: 96,
          textAlign: 'right',
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        step {Math.min(selected + 1, stepCount)}/{stepCount} · {currentMs}ms
      </span>

      <select className="t-select" value={speed} onChange={(e) => onSpeed(parseFloat(e.target.value))} title="Speed">
        <option value={0.5}>0.5×</option>
        <option value={1}>1×</option>
        <option value={2}>2×</option>
        <option value={4}>4×</option>
      </select>
    </div>
  )
}

function Chevron({ left }: { left?: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
      <path d={left ? 'm15 18-6-6 6-6' : 'm9 18 6-6-6-6'} />
    </svg>
  )
}
