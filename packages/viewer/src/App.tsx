import { useState, useEffect } from 'react'
import { fetchTraces } from './api'
import type { IndexEntry } from './types'
import TraceSidebar from './components/TraceSidebar'
import TraceViewer from './components/TraceViewer'
import LiveViewer from './components/LiveViewer'
import { JsonTraceAdapter } from './core/json-adapter'
import { WsLiveAdapter } from './core/ws-live-adapter'

export default function App() {
  // Live mode: ?mode=live routes to the device inspector, bypassing trace list.
  const params = new URLSearchParams(location.search)
  if (params.get('mode') === 'live') {
    const wsUrl = `ws://${location.host}/ws?t=${encodeURIComponent(params.get('t') ?? '')}`
    return (
      <div style={{ display: 'flex', height: '100vh', overflow: 'hidden' }}>
        <LiveViewer adapter={new WsLiveAdapter(wsUrl)} />
      </div>
    )
  }

  return <TraceApp />
}

function TraceApp() {
  const [traces, setTraces] = useState<IndexEntry[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    // Honour ?trace=name query param so show-trace can deep-link.
    const param = new URLSearchParams(location.search).get('trace')
    if (param) setSelected(param)

    fetchTraces()
      .then(setTraces)
      .catch((e) => setError((e as Error).message))
  }, [])

  return (
    <div style={{ display: 'flex', height: '100vh', overflow: 'hidden' }}>
      <TraceSidebar traces={traces} selected={selected} onSelect={setSelected} error={error} />
      <div style={{ flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
        {selected ? <TraceViewer key={selected} adapter={new JsonTraceAdapter(selected)} /> : <EmptyState />}
      </div>
    </div>
  )
}

function EmptyState() {
  return (
    <div
      style={{
        flex: 1,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexDirection: 'column',
        gap: 12,
        color: 'var(--color-muted)',
      }}
    >
      <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d="M9 17H7A5 5 0 0 1 7 7h2" />
        <path d="M15 7h2a5 5 0 0 1 0 10h-2" />
        <line x1="8" y1="12" x2="16" y2="12" />
      </svg>
      <span style={{ fontSize: 14 }}>Select a trace to inspect it</span>
    </div>
  )
}
