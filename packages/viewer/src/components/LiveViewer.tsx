import { useState, useEffect, useCallback } from 'react'
import type { WsLiveAdapter } from '../core/ws-live-adapter'
import type { ActionRequest } from '../core/adapter'
import ScreenshotView from './ScreenshotView'
import OverlayLayer from './OverlayLayer'
import Inspector from './Inspector'

type NaturalSize = { w: number; h: number }

type Props = { adapter: WsLiveAdapter }

export default function LiveViewer({ adapter }: Props) {
  const [, setTick]             = useState(0)
  const [naturalSize, setNaturalSize] = useState<NaturalSize | null>(null)
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [hoveredNodeId, setHoveredNodeId]   = useState<string | null>(null)
  const [paused, setPaused]     = useState(false)
  const [error, setError]       = useState<string | null>(null)

  useEffect(() => {
    adapter.load().catch(e => setError((e as Error).message))
    const unsub = adapter.subscribe(() => setTick(t => t + 1))
    return () => { unsub(); adapter.disconnect() }
  }, [adapter])

  const nodes        = adapter.getNodes(0)
  const ssUrl        = adapter.getScreenshotUrl(0)
  const recentEvents = adapter.getRecentEvents()

  const handleAction = useCallback((action: ActionRequest) => {
    adapter.performAction?.(action)
  }, [adapter])

  const handlePause = useCallback(() => {
    if (paused) { adapter.resume(); setPaused(false) }
    else        { adapter.pause();  setPaused(true)  }
  }, [paused, adapter])

  if (error) {
    return (
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
        <span style={{ color: 'var(--color-fail)', fontSize: 13 }}>{error}</span>
        <span style={{ color: 'var(--color-muted)', fontSize: 11 }}>
          Make sure <code>moblight connect</code> has been run first.
        </span>
      </div>
    )
  }

  return (
    <div style={{ flex: 1, display: 'flex', overflow: 'hidden' }}>
      {/* Main area — screenshot + overlay */}
      <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', padding: '20px 32px', gap: 16 }}>
        <LiveHeader nodes={nodes} paused={paused} onPause={handlePause} />
        {ssUrl
          ? (
            <ScreenshotView
              image={ssUrl}
              onLoad={(w, h) => setNaturalSize({ w, h })}
            >
              <OverlayLayer
                nodes={nodes}
                naturalSize={naturalSize}
                selectedNodeId={selectedNodeId}
                hoveredNodeId={hoveredNodeId}
                onSelect={setSelectedNodeId}
                onHover={setHoveredNodeId}
              />
            </ScreenshotView>
          )
          : <NoScreenshot />
        }
      </div>

      {/* Inspector — node tree + live events */}
      <Inspector
        nodes={nodes}
        selectedNodeId={selectedNodeId}
        onSelectNode={setSelectedNodeId}
        events={recentEvents}
        onAction={handleAction}
        hoveredNodeId={hoveredNodeId}
        onHoverNode={setHoveredNodeId}
      />
    </div>
  )
}

function LiveHeader({ nodes, paused, onPause }: { nodes: unknown[]; paused: boolean; onPause: () => void }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <span style={{
        width: 7, height: 7, borderRadius: '50%', flexShrink: 0,
        background: paused ? 'var(--color-warn)' : 'var(--color-pass)',
        boxShadow: paused ? '0 0 6px rgba(220,220,170,.7)' : '0 0 6px rgba(78,201,176,.7)',
      }} />
      <span style={{ fontWeight: 600, fontSize: 13 }}>{paused ? 'Paused' : 'Live'}</span>
      <span style={{ color: 'var(--color-muted)', fontSize: 11 }}>
        {nodes.length} node{nodes.length !== 1 ? 's' : ''}
      </span>
      <button
        onClick={onPause}
        style={{
          marginLeft: 'auto', fontSize: 10, padding: '2px 9px',
          background: paused ? 'rgba(55,148,255,.15)' : 'transparent',
          color: paused ? 'var(--color-accent)' : 'var(--color-muted)',
          border: `1px solid ${paused ? 'var(--color-accent)' : 'var(--color-border)'}`,
          borderRadius: 3, cursor: 'pointer',
        }}
      >
        {paused ? 'Resume' : 'Pause'}
      </button>
    </div>
  )
}

function NoScreenshot() {
  return (
    <div style={{
      height: 200, display: 'flex', alignItems: 'center', justifyContent: 'center',
      border: '1px dashed var(--color-border)', borderRadius: 6,
      color: 'var(--color-muted)', fontSize: 12,
    }}>
      Waiting for screenshot…
    </div>
  )
}
