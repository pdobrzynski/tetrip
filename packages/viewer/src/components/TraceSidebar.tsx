import { useState } from 'react'
import { traceKey, type IndexEntry } from '../types'
import { Logo } from './Logo'
import { Dot, Eyebrow, Pill, ThemeToggle } from './ui'

type Props = {
  traces: IndexEntry[]
  selected: string | null
  onSelect: (name: string) => void
  error: string | null
}

type StatusFilter = 'all' | 'fail' | 'pass'

function fileLabel(file: string): string {
  const base = file.split(/[/\\]/).pop() ?? file
  return base.replace(/\.tsx?$/, '')
}

export default function TraceSidebar({ traces, selected, onSelect, error }: Props) {
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<StatusFilter>('all')
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())

  const failed = traces.filter((t) => t.status === 'fail').length
  const passed = traces.length - failed

  const visible = traces.filter((t) => {
    if (status === 'fail' && t.status !== 'fail') return false
    if (status === 'pass' && t.status === 'fail') return false
    if (query.trim() && !t.name.toLowerCase().includes(query.toLowerCase())) return false
    return true
  })

  const hasFileInfo = visible.some((t) => t.file)
  // Same tests on several devices: tell the runs apart.
  const multiDevice = new Set(traces.map((t) => t.device)).size > 1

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
        width: 272,
        flexShrink: 0,
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--color-sidebar)',
        borderRight: '1px solid var(--color-border)',
        overflow: 'hidden',
      }}
    >
      {/* Header */}
      <div style={{ padding: '20px 16px 12px', flexShrink: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 9, marginBottom: 18, padding: '0 4px' }}>
          <Logo size={22} />
          <span style={{ fontWeight: 600, fontSize: 16, color: 'var(--color-text-strong)', letterSpacing: '-.01em' }}>
            Tetrip
          </span>
          <span style={{ fontSize: 12, color: 'var(--color-muted)', marginTop: 2 }}>Traces</span>
        </div>

        <div style={{ position: 'relative' }}>
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            style={{
              position: 'absolute',
              left: 10,
              top: 9,
              color: 'var(--color-muted)',
              pointerEvents: 'none',
            }}
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <input
            className="t-input"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search tests"
            style={{ width: '100%', paddingLeft: 30 }}
          />
        </div>

        {traces.length > 0 && (
          <div style={{ display: 'flex', gap: 6, marginTop: 12 }}>
            <Pill small active={status === 'all'} onClick={() => setStatus('all')}>
              All {traces.length}
            </Pill>
            <Pill small active={status === 'fail'} onClick={() => setStatus('fail')}>
              Failed {failed}
            </Pill>
            <Pill small active={status === 'pass'} onClick={() => setStatus('pass')}>
              Passed {passed}
            </Pill>
          </div>
        )}
      </div>

      {/* Trace list */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '4px 8px 12px' }}>
        {error && <div style={{ padding: '12px 8px', color: 'var(--color-fail)', fontSize: 12 }}>{error}</div>}
        {traces.length === 0 && !error && <Empty>No traces found</Empty>}
        {traces.length > 0 && visible.length === 0 && <Empty>No matches</Empty>}
        {hasFileInfo
          ? [...groups.entries()].map(([file, items]) => {
              const label = file === '__unknown__' ? 'Unknown' : fileLabel(file)
              const isCollapsed = collapsed.has(file)
              return (
                <div key={file} style={{ marginBottom: 6 }}>
                  <button
                    onClick={() => toggleCollapse(file)}
                    title={file}
                    style={{
                      width: '100%',
                      textAlign: 'left',
                      padding: '12px 8px 6px',
                      background: 'transparent',
                      border: 'none',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                    }}
                  >
                    <svg
                      width="8"
                      height="8"
                      viewBox="0 0 8 8"
                      fill="var(--color-muted)"
                      style={{
                        flexShrink: 0,
                        transform: isCollapsed ? 'rotate(-90deg)' : 'none',
                        transition: 'transform .15s',
                      }}
                    >
                      <path d="M0 2l4 4 4-4z" />
                    </svg>
                    <Eyebrow
                      style={{
                        flex: 1,
                        minWidth: 0,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {label}
                    </Eyebrow>
                    <span style={{ fontSize: 11, color: 'var(--color-muted)' }}>{items.length}</span>
                  </button>
                  {!isCollapsed &&
                    items.map((t) => (
                      <TraceItem
                        key={traceKey(t)}
                        entry={t}
                        active={traceKey(t) === selected}
                        showDevice={multiDevice}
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
                showDevice={multiDevice}
                onClick={() => onSelect(traceKey(t))}
              />
            ))}
      </div>

      {/* Footer */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '8px 12px 8px 20px',
          borderTop: '1px solid var(--color-border)',
          flexShrink: 0,
        }}
      >
        <span style={{ flex: 1, fontSize: 12, color: 'var(--color-muted)' }}>
          {traces.length} trace{traces.length === 1 ? '' : 's'}
        </span>
        <ThemeToggle />
      </div>
    </aside>
  )
}

function Empty({ children }: { children: React.ReactNode }) {
  return <div style={{ padding: '16px 8px', color: 'var(--color-muted)', fontSize: 12 }}>{children}</div>
}

function TraceItem({
  entry,
  active,
  showDevice,
  onClick,
}: {
  entry: IndexEntry
  active: boolean
  showDevice: boolean
  onClick: () => void
}) {
  const isFail = entry.status === 'fail'

  return (
    <button
      className="t-row"
      onClick={onClick}
      title={entry.device ? `${entry.name} · ${entry.device}` : entry.name}
      style={{
        width: '100%',
        textAlign: 'left',
        padding: '8px 10px',
        margin: '1px 0',
        borderRadius: 8,
        cursor: 'pointer',
        display: 'flex',
        alignItems: 'center',
        gap: 9,
        color: 'inherit',
        ...(active
          ? {
              background: 'var(--color-surface)',
              border: '1px solid var(--color-border)',
              boxShadow: 'var(--shadow-sm)',
            }
          : { background: undefined, border: '1px solid transparent' }),
      }}
    >
      <Dot color={isFail ? 'var(--color-fail)' : 'var(--color-pass)'} size={7} />
      <span
        style={{
          flex: 1,
          minWidth: 0,
          fontWeight: active ? 600 : 400,
          fontSize: 13,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          color: active ? 'var(--color-text-strong)' : 'var(--color-text)',
        }}
      >
        {entry.name}
        {showDevice && entry.device && (
          <span
            style={{
              display: 'block',
              fontSize: 11,
              fontWeight: 400,
              color: 'var(--color-muted)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {entry.device}
          </span>
        )}
      </span>
    </button>
  )
}
