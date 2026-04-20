import { useState } from 'react'
import type { IndexEntry } from '../types'

type Props = {
  traces:   IndexEntry[]
  selected: string | null
  onSelect: (name: string) => void
  error:    string | null
}

export default function TraceSidebar({ traces, selected, onSelect, error }: Props) {
  const [query, setQuery] = useState('')

  const failed  = traces.filter(t => t.status === 'fail').length
  const passed  = traces.filter(t => t.status === 'pass').length

  const visible = query.trim()
    ? traces.filter(t => t.name.toLowerCase().includes(query.toLowerCase()))
    : traces

  return (
    <aside style={{
      width: 260, flexShrink: 0, display: 'flex', flexDirection: 'column',
      background: 'var(--color-surface)', borderRight: '1px solid var(--color-border)',
      overflow: 'hidden',
    }}>
      {/* Header */}
      <div style={{ padding: '16px 16px 12px', borderBottom: '1px solid var(--color-border)', flexShrink: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--color-accent)" strokeWidth="2">
            <circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>
          </svg>
          <span style={{ fontWeight: 600, fontSize: 14, letterSpacing: '.02em' }}>Moblight</span>
        </div>
        {traces.length > 0 && (
          <div style={{ display: 'flex', gap: 12, fontSize: 11, marginBottom: 10 }}>
            {failed > 0 && <span style={{ color: 'var(--color-fail)' }}>{failed} failed</span>}
            {passed > 0 && <span style={{ color: 'var(--color-pass)' }}>{passed} passed</span>}
          </div>
        )}
        {/* Search */}
        <input
          type="text"
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="Search tests…"
          style={{
            width: '100%', fontSize: 11, padding: '4px 8px',
            background: 'var(--color-bg)', color: 'var(--color-text)',
            border: '1px solid var(--color-border)', borderRadius: 3,
            outline: 'none', boxSizing: 'border-box',
          }}
          onFocus={e => (e.currentTarget.style.borderColor = 'var(--color-accent)')}
          onBlur={e  => (e.currentTarget.style.borderColor = 'var(--color-border)')}
        />
      </div>

      {/* Trace list */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '4px 0' }}>
        {error && (
          <div style={{ padding: '12px 16px', color: 'var(--color-fail)', fontSize: 12 }}>
            {error}
          </div>
        )}
        {traces.length === 0 && !error && (
          <div style={{ padding: '16px', color: 'var(--color-muted)', fontSize: 12 }}>
            No traces found
          </div>
        )}
        {visible.length === 0 && query && (
          <div style={{ padding: '16px', color: 'var(--color-muted)', fontSize: 12 }}>
            No matches
          </div>
        )}
        {visible.map(t => (
          <TraceItem
            key={t.name}
            entry={t}
            active={t.name === selected}
            onClick={() => onSelect(t.name)}
          />
        ))}
      </div>
    </aside>
  )
}

function TraceItem({ entry, active, onClick }: {
  entry: IndexEntry; active: boolean; onClick: () => void
}) {
  const isFail = entry.status === 'fail'

  return (
    <button
      onClick={onClick}
      style={{
        width: '100%', textAlign: 'left', padding: '7px 12px',
        background: active ? 'rgba(55,148,255,0.18)' : 'transparent',
        borderLeft: active ? '2px solid var(--color-accent)' : '2px solid transparent',
        cursor: 'pointer', border: 'none', color: 'inherit',
        display: 'flex', alignItems: 'center', gap: 8,
      }}
      onMouseEnter={e => { if (!active) (e.currentTarget as HTMLElement).style.background = 'var(--color-hover)' }}
      onMouseLeave={e => { if (!active) (e.currentTarget as HTMLElement).style.background = 'transparent' }}
    >
      <span style={{
        width: 7, height: 7, borderRadius: '50%', flexShrink: 0,
        background: isFail ? 'var(--color-fail)' : 'var(--color-pass)',
        boxShadow: isFail ? '0 0 6px rgba(244,135,113,.5)' : '0 0 6px rgba(78,201,176,.5)',
      }} />
      <span style={{
        flex: 1, minWidth: 0, fontWeight: 500, fontSize: 12,
        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        color: active ? 'var(--color-accent)' : 'var(--color-text)',
      }}>
        {entry.name}
      </span>
    </button>
  )
}
