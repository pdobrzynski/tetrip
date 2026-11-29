import { useState, useEffect, useCallback, useRef } from 'react'
import type { WsLiveAdapter } from '../core/ws-live-adapter'
import type { ActionRequest } from '../core/adapter'
import ScreenshotView from './ScreenshotView'
import OverlayLayer from './OverlayLayer'
import { AppSourcePanel, ElementInspector } from './Inspector'
import NetworkPanel from './NetworkPanel'
import ResizablePanel from './ResizablePanel'
import { Logo } from './Logo'
import { Button, Dot, ThemeToggle, tint } from './ui'

type NaturalSize = { w: number; h: number }

/** Below this the device screen scrolls rather than shrinking further. */
const MIN_SCREEN_HEIGHT = 240

type Props = { adapter: WsLiveAdapter }

export default function LiveViewer({ adapter }: Props) {
  const [, setTick] = useState(0)
  const [naturalSize, setNaturalSize] = useState<NaturalSize | null>(null)
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null)
  const [paused, setPaused] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [networkOpen, setNetworkOpen] = useState(true)
  const [screenHeight, setScreenHeight] = useState<number | null>(null)
  const screenObserver = useRef<ResizeObserver | null>(null)

  // The device screen fits the space the toolbar and network panel leave it.
  const screenArea = useCallback((el: HTMLDivElement | null) => {
    screenObserver.current?.disconnect()
    if (!el) return
    screenObserver.current = new ResizeObserver(([entry]) => {
      if (entry) setScreenHeight(Math.floor(entry.contentRect.height))
    })
    screenObserver.current.observe(el)
  }, [])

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
            ref={screenArea}
            style={{
              flex: 1,
              minHeight: 0,
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              padding: '24px 32px',
              gap: 16,
              background: 'var(--color-canvas)',
            }}
          >
            {ssUrl ? (
              <ScreenshotView
                image={ssUrl}
                maxHeight={screenHeight === null ? undefined : Math.max(MIN_SCREEN_HEIGHT, screenHeight)}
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
        <ResizablePanel
          storageKey="tetrip.live.networkHeight"
          defaultHeight={() => Math.min(320, window.innerHeight * 0.3)}
          reserve={52 + MIN_SCREEN_HEIGHT + 48}
        >
          <NetworkPanel
            entries={network.entries}
            empty="Waiting for requests - use the app on the device."
            live={{ inspect: network.inspect, onClear: () => adapter.clearNetwork() }}
            app={network.app}
          />
        </ResizablePanel>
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
        height: 52,
        padding: '0 16px',
        flexShrink: 0,
        borderBottom: '1px solid var(--color-border)',
        background: 'var(--color-bg)',
      }}
    >
      <Logo size={20} />
      <span style={{ fontWeight: 600, fontSize: 15, color: 'var(--color-text-strong)' }}>Tetrip</span>
      <span style={{ fontSize: 12, color: 'var(--color-muted)', marginRight: 6 }}>Live inspector</span>
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          height: 24,
          padding: '0 10px',
          borderRadius: 999,
          fontSize: 12,
          fontWeight: 500,
          color: 'var(--color-text-strong)',
          background: tint(paused ? 'var(--color-warn)' : 'var(--color-pass)', 8),
          border: `1px solid ${tint(paused ? 'var(--color-warn)' : 'var(--color-pass)', 30)}`,
        }}
      >
        <Dot color={paused ? 'var(--color-warn)' : 'var(--color-pass)'} size={7} />
        {paused ? 'Paused' : 'Live'}
      </span>
      <span style={{ color: 'var(--color-muted)', fontSize: 12 }}>
        {nodes.length} node{nodes.length !== 1 ? 's' : ''}
      </span>

      <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
        <Button onClick={() => onAction({ kind: 'goBack' })}>← Back</Button>
        {network && (
          <Button active={network.open} onClick={network.toggle}>
            Network {network.count}
          </Button>
        )}
        <Button variant={paused ? 'primary' : undefined} onClick={onPause}>
          {paused ? 'Resume' : 'Pause'}
        </Button>
        <ThemeToggle />
      </div>
    </div>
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
        border: '1px dashed var(--color-border-strong)',
        borderRadius: 12,
        color: 'var(--color-muted)',
        fontSize: 12,
      }}
    >
      Waiting for screenshot…
    </div>
  )
}
