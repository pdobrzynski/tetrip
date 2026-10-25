import { useState } from 'react'
import { traceKey, type IndexEntry } from '../types'

type Props = {
  traces: IndexEntry[]
  selected: string | null
  onSelect: (name: string) => void
  error: string | null
}

function fileLabel(file: string): string {
  const base = file.split(/[/\\]/).pop() ?? file
  return base.replace(/\.tsx?$/, '')
}

export default function TraceSidebar({ traces, selected, onSelect, error }: Props) {
  const [query, setQuery] = useState('')
  const [showPass, setShowPass] = useState(true)
  const [showFail, setShowFail] = useState(true)
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())

  const failed = traces.filter((t) => t.status === 'fail').length
  const passed = traces.filter((t) => t.status === 'pass').length

  const visible = traces.filter((t) => {
    if (!showPass && t.status !== 'fail') return false
    if (!showFail && t.status === 'fail') return false
    if (query.trim() && !t.name.toLowerCase().includes(query.toLowerCase())) return false
    return true
  })

  const hasFileInfo = visible.some((t) => t.file)

  const groups = new Map<string, IndexEntry[]>()
  if (hasFileInfo) {
    for (const t of visible) {
      const key = t.file ?? '__unknown__'
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key)!.push(t)
    }
  }

  const toggleCollapse = (key: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  return (
    <aside
      style={{
        width: 260,
        flexShrink: 0,
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--color-surface)',
        borderRight: '1px solid var(--color-border)',
        overflow: 'hidden',
      }}
    >
      {/* Header */}
      <div style={{ padding: '16px 16px 12px', borderBottom: '1px solid var(--color-border)', flexShrink: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--color-accent)" strokeWidth="2">
            <circle cx="12" cy="12" r="10" />
            <polyline points="12 6 12 12 16 14" />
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
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search tests…"
          style={{
            width: '100%',
            fontSize: 11,
            padding: '4px 8px',
            background: 'var(--color-bg)',
            color: 'var(--color-text)',
            border: '1px solid var(--color-border)',
            borderRadius: 3,
            outline: 'none',
            boxSizing: 'border-box',
          }}
          onFocus={(e) => (e.currentTarget.style.borderColor = 'var(--color-accent)')}
          onBlur={(e) => (e.currentTarget.style.borderColor = 'var(--color-border)')}
        />
        {/* Pass/Fail filters */}
        <div style={{ display: 'flex', gap: 14, marginTop: 8 }}>
          <FilterCheck label="Pass" color="var(--color-pass)" checked={showPass} onChange={setShowPass} />
          <FilterCheck label="Fail" color="var(--color-fail)" checked={showFail} onChange={setShowFail} />
        </div>
      </div>

      {/* Trace list */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '4px 0' }}>
        {error && <div style={{ padding: '12px 16px', color: 'var(--color-fail)', fontSize: 12 }}>{error}</div>}
        {traces.length === 0 && !error && (
          <div style={{ padding: '16px', color: 'var(--color-muted)', fontSize: 12 }}>No traces found</div>
        )}
        {visible.length === 0 && (query.trim() || !showPass || !showFail) && (
          <div style={{ padding: '16px', color: 'var(--color-muted)', fontSize: 12 }}>No matches</div>
        )}
        {hasFileInfo
          ? [...groups.entries()].map(([file, items]) => {
              const label = file === '__unknown__' ? 'Unknown' : fileLabel(file)
              const isCollapsed = collapsed.has(file)
              return (
                <div key={file}>
                  <button
                    onClick={() => toggleCollapse(file)}
                    style={{
                      width: '100%',
                      textAlign: 'left',
                      padding: '5px 10px 5px 12px',
                      background: 'transparent',
                      border: 'none',
                      borderTop: '1px solid var(--color-border)',
                      cursor: 'pointer',
                      color: 'var(--color-muted)',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 5,
                      fontSize: 10,
                      fontWeight: 600,
                      letterSpacing: '.04em',
                      textTransform: 'uppercase',
                    }}
                    onMouseEnter={(e) => ((e.currentTarget as HTMLElement).style.color = 'var(--color-text)')}
                    onMouseLeave={(e) => ((e.currentTarget as HTMLElement).style.color = 'var(--color-muted)')}
                  >
                    <svg
                      width="8"
                      height="8"
                      viewBox="0 0 8 8"
                      fill="currentColor"
                      style={{
                        flexShrink: 0,
                        transform: isCollapsed ? 'rotate(-90deg)' : 'none',
                        transition: 'transform .15s',
                      }}
                    >
                      <path d="M0 2l4 4 4-4z" />
                    </svg>
                    <span
                      style={{
                        flex: 1,
                        minWidth: 0,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {label}
                    </span>
                    <span style={{ flexShrink: 0, opacity: 0.5 }}>{items.length}</span>
                  </button>
                  {!isCollapsed &&
                    items.map((t) => (
                      <TraceItem
                        key={traceKey(t)}
                        entry={t}
                        active={traceKey(t) === selected}
                        onClick={() => onSelect(traceKey(t))}
                      />
                    ))}
                </div>
              )
            })
          : visible.map((t) => (
              <TraceItem
                key={traceKey(t)}
                entry={t}
                active={traceKey(t) === selected}
                onClick={() => onSelect(traceKey(t))}
              />
            ))}
      </div>
    </aside>
  )
}

function FilterCheck({
  label,
  color,
  checked,
  onChange,
}: {
  label: string
  color: string
  checked: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <label
      style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, cursor: 'pointer', userSelect: 'none' }}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        style={{ accentColor: color, cursor: 'pointer', margin: 0 }}
      />
      <span style={{ color }}>{label}</span>
    </label>
  )
}

function TraceItem({ entry, active, onClick }: { entry: IndexEntry; active: boolean; onClick: () => void }) {
  const isFail = entry.status === 'fail'

  return (
    <button
      onClick={onClick}
      style={{
        width: '100%',
        textAlign: 'left',
        padding: '7px 12px',
        background: active ? 'rgba(55,148,255,0.18)' : 'transparent',
        borderLeft: active ? '2px solid var(--color-accent)' : '2px solid transparent',
        cursor: 'pointer',
        border: 'none',
        color: 'inherit',
        display: 'flex',
        alignItems: 'center',
        gap: 8,
      }}
      onMouseEnter={(e) => {
        if (!active) (e.currentTarget as HTMLElement).style.background = 'var(--color-hover)'
      }}
      onMouseLeave={(e) => {
        if (!active) (e.currentTarget as HTMLElement).style.background = 'transparent'
      }}
    >
      <span
        style={{
          width: 7,
          height: 7,
          borderRadius: '50%',
          flexShrink: 0,
          background: isFail ? 'var(--color-fail)' : 'var(--color-pass)',
          boxShadow: isFail ? '0 0 6px rgba(244,135,113,.5)' : '0 0 6px rgba(78,201,176,.5)',
        }}
      />
      <span
        style={{
          flex: 1,
          minWidth: 0,
          fontWeight: 500,
          fontSize: 12,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          color: active ? 'var(--color-accent)' : 'var(--color-text)',
        }}
      >
        {entry.name}
        {entry.device && <span style={{ fontWeight: 400, color: 'var(--color-muted)' }}> · {entry.device}</span>}
      </span>
    </button>
  )
}
