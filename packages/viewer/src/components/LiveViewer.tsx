import { useState, useEffect, useCallback } from 'react'
import type { WsLiveAdapter } from '../core/ws-live-adapter'
import type { ActionRequest } from '../core/adapter'
import ScreenshotView from './ScreenshotView'
import OverlayLayer from './OverlayLayer'
import { AppSourcePanel, ElementInspector } from './Inspector'
import NetworkPanel from './NetworkPanel'
import { Logo } from './Logo'

type NaturalSize = { w: number; h: number }

type Props = { adapter: WsLiveAdapter }

export default function LiveViewer({ adapter }: Props) {
  const [, setTick] = useState(0)
  const [naturalSize, setNaturalSize] = useState<NaturalSize | null>(null)
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null)
  const [paused, setPaused] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [networkOpen, setNetworkOpen] = useState(true)

  useEffect(() => {
    adapter.load().catch((e) => setError((e as Error).message))
    const unsub = adapter.subscribe(() => setTick((t) => t + 1))
    return () => {
      unsub()
      adapter.disconnect()
    }
  }, [adapter])

  const nodes = adapter.getNodes(0)
  const rootNodes = adapter.getRootNodes()
  const ssUrl = adapter.getScreenshotUrl(0)
  const recentEvents = adapter.getRecentEvents()
  const network = adapter.getNetwork()

  const handleAction = useCallback(
    (action: ActionRequest) => {
      adapter.performAction?.(action)
    },
    [adapter]
  )

  const handlePause = useCallback(() => {
    if (paused) {
      adapter.resume()
      setPaused(false)
    } else {
      adapter.pause()
      setPaused(true)
    }
  }, [paused, adapter])

  if (error) {
    return (
      <div
        style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
        }}
      >
        <span style={{ color: 'var(--color-fail)', fontSize: 13 }}>{error}</span>
        <span style={{ color: 'var(--color-muted)', fontSize: 11 }}>
          Make sure <code>tetrip connect</code> has been run first.
        </span>
      </div>
    )
  }

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      <div style={{ flex: 1, display: 'flex', overflow: 'hidden', minHeight: 0 }}>
        {/* Left - App Source (node tree + events) */}
        <AppSourcePanel
          nodes={nodes}
          rootNodes={rootNodes}
          events={recentEvents}
          selectedNodeId={selectedNodeId}
          onSelectNode={setSelectedNodeId}
          hoveredNodeId={hoveredNodeId}
          onHoverNode={setHoveredNodeId}
        />

        {/* Middle - device toolbar + screenshot */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', minWidth: 0 }}>
          <DeviceToolbar
            paused={paused}
            onPause={handlePause}
            onAction={handleAction}
            nodes={nodes}
            network={
              network && { count: network.entries.length, open: networkOpen, toggle: () => setNetworkOpen((o) => !o) }
            }
          />
          <div
            style={{
              flex: 1,
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              padding: '20px 32px',
              gap: 16,
            }}
          >
            {ssUrl ? (
              <ScreenshotView image={ssUrl} onLoad={(w, h) => setNaturalSize({ w, h })}>
                <OverlayLayer
                  nodes={nodes}
                  naturalSize={naturalSize}
                  selectedNodeId={selectedNodeId}
                  hoveredNodeId={hoveredNodeId}
                  onSelect={setSelectedNodeId}
                  onHover={setHoveredNodeId}
                />
              </ScreenshotView>
            ) : (
              <NoScreenshot />
            )}
          </div>
        </div>

        {/* Right - Selected element (properties + locators + actions) */}
        <ElementInspector nodes={nodes} selectedNodeId={selectedNodeId} onAction={handleAction} />
      </div>

      {/* Bottom - the device's requests (serve's network panel) */}
      {network && networkOpen && (
        <div
          style={{
            height: '38vh',
            flexShrink: 0,
            borderTop: '1px solid var(--color-border)',
            background: 'var(--color-surface)',
          }}
        >
          <NetworkPanel
            entries={network.entries}
            inspect={network.inspect}
            app={network.app}
            onClear={() => adapter.clearNetwork()}
          />
        </div>
      )}
    </div>
  )
}

function DeviceToolbar({
  nodes,
  paused,
  onPause,
  onAction,
  network,
}: {
  nodes: unknown[]
  paused: boolean
  onPause: () => void
  onAction: (action: ActionRequest) => void
  /** Null when serve runs with --no-network. */
  network: { count: number; open: boolean; toggle: () => void } | null
}) {
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '8px 16px',
        flexShrink: 0,
        borderBottom: '1px solid var(--color-border)',
      }}
    >
      <Logo size={18} />
      <span style={{ fontWeight: 600, fontSize: 13, color: 'var(--color-text-strong)', marginRight: 6 }}>Tetrip</span>
      <span
        style={{
          width: 7,
          height: 7,
          borderRadius: '50%',
          flexShrink: 0,
          background: paused ? 'var(--color-warn)' : 'var(--color-pass)',
          boxShadow: paused ? '0 0 6px rgba(var(--color-warn-rgb),.7)' : '0 0 6px rgba(var(--color-pass-rgb),.7)',
        }}
      />
      <span style={{ fontWeight: 600, fontSize: 13 }}>{paused ? 'Paused' : 'Live'}</span>
      <span style={{ color: 'var(--color-muted)', fontSize: 11 }}>
        {nodes.length} node{nodes.length !== 1 ? 's' : ''}
      </span>

      <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
        <ToolbarBtn onClick={() => onAction({ kind: 'goBack' })}>← Back</ToolbarBtn>
        {network && (
          <ToolbarBtn active={network.open} onClick={network.toggle}>
            Network {network.count}
          </ToolbarBtn>
        )}
        <ToolbarBtn active={paused} onClick={onPause}>
          {paused ? 'Resume' : 'Pause'}
        </ToolbarBtn>
      </div>
    </div>
  )
}

function ToolbarBtn({
  children,
  onClick,
  active,
}: {
  children: React.ReactNode
  onClick: () => void
  active?: boolean
}) {
  return (
    <button
      onClick={onClick}
      style={{
        fontSize: 11,
        padding: '3px 10px',
        background: active ? 'rgba(var(--color-accent-rgb),.15)' : 'transparent',
        color: active ? 'var(--color-accent)' : 'var(--color-muted)',
        border: `1px solid ${active ? 'var(--color-accent)' : 'var(--color-border)'}`,
        borderRadius: 3,
        cursor: 'pointer',
      }}
    >
      {children}
    </button>
  )
}

function NoScreenshot() {
  return (
    <div
      style={{
        height: 200,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        border: '1px dashed var(--color-border)',
        borderRadius: 6,
        color: 'var(--color-muted)',
        fontSize: 12,
      }}
    >
      Waiting for screenshot…
    </div>
  )
}
