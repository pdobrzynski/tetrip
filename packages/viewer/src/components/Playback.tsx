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
  const btn = (label: string, onClick: () => void, active = false) => (
    <button
      onClick={onClick}
      style={{
        background: active ? 'var(--color-accent-dim)' : 'rgba(255,255,255,0.07)',
        border: 'none',
        color: active ? '#fff' : 'var(--color-text)',
        padding: '3px 10px',
        borderRadius: 4,
        cursor: 'pointer',
        fontSize: 12,
        fontWeight: 600,
        letterSpacing: '.02em',
        transition: 'background .15s',
      }}
    >
      {label}
    </button>
  )

  return (
    <div
      style={{
        background: 'rgba(var(--color-bg-rgb),.95)',
        borderTop: '1px solid var(--color-border)',
        padding: '6px 16px',
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        flexShrink: 0,
      }}
    >
      {/* Prev / Play-Pause / Next */}
      {btn('◀', () => onScrub(Math.max(0, selected - 1)))}
      {playing ? btn('⏸ Pause', onPause, true) : btn('▶ Play', onPlay)}
      {btn('▶', () => onScrub(Math.min(stepCount - 1, selected + 1)))}

      {/* Scrubber */}
      <input
        type="range"
        min={0}
        max={Math.max(0, stepCount - 1)}
        value={selected}
        onChange={(e) => onScrub(parseInt(e.target.value, 10))}
        style={{ flex: 1, accentColor: 'var(--color-accent)', cursor: 'pointer' }}
      />

      {/* Current time */}
      <span style={{ color: 'var(--color-muted)', fontSize: 11, minWidth: 52, textAlign: 'right' }}>{currentMs}ms</span>

      {/* Speed */}
      <select
        value={speed}
        onChange={(e) => onSpeed(parseFloat(e.target.value))}
        style={{
          background: 'rgba(255,255,255,0.07)',
          border: '1px solid var(--color-border)',
          color: 'var(--color-text)',
          padding: '2px 6px',
          borderRadius: 4,
          fontSize: 11,
          cursor: 'pointer',
        }}
      >
        <option value={0.5}>0.5×</option>
        <option value={1}>1×</option>
        <option value={2}>2×</option>
        <option value={4}>4×</option>
      </select>
    </div>
  )
}
