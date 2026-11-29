import { useLayoutEffect, useRef, useState } from 'react'
import type { Step } from '../types'
import { formatBytes, networkLabel, routeSnippet } from '../api'
import type { UINode } from '../core/adapter'
import ScreenshotView from './ScreenshotView'
import OverlayLayer from './OverlayLayer'
import { Button } from './ui'

type NaturalSize = { w: number; h: number }

type Props = {
  step: Step | null
  lastSsUrl: string | null
  nodes: UINode[]
  selectedNodeId: string | null
  onSelectNode: (id: string) => void
  hoveredNodeId?: string | null
  onHoverNode?: (id: string | null) => void
}

export default function DetailPanel({
  step,
  lastSsUrl,
  nodes,
  selectedNodeId,
  onSelectNode,
  hoveredNodeId,
  onHoverNode,
}: Props) {
  const [naturalSize, setNaturalSize] = useState<NaturalSize | null>(null)
  const ssUrl = step ? (step.ssUrl ?? lastSsUrl) : null
  const panelRef = useRef<HTMLDivElement>(null)
  const shotRowRef = useRef<HTMLDivElement>(null)
  const saveRef = useRef<HTMLDivElement>(null)
  // Centre of the free space between the screenshot and the panel's right edge, or null when the
  // button does not fit there and goes above the screenshot instead.
  const [saveLeft, setSaveLeft] = useState<number | null>(null)

  useLayoutEffect(() => {
    const panel = panelRef.current
    const row = shotRowRef.current
    const img = row?.querySelector('img')
    if (!panel || !row || !img) return
    const place = () => {
      const gapStart = img.getBoundingClientRect().right
      const gapEnd = panel.getBoundingClientRect().left + panel.clientWidth
      const fits = gapEnd - gapStart >= (saveRef.current?.offsetWidth ?? 0) + 24
      setSaveLeft(fits ? (gapStart + gapEnd) / 2 - row.getBoundingClientRect().left : null)
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(panel)
    observer.observe(img)
    return () => observer.disconnect()
  }, [ssUrl])

  if (!step) {
    return (
      <div
        style={{
          flex: 1,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--color-muted)',
          fontSize: 13,
          background: 'var(--color-canvas)',
        }}
      >
        Select a step
      </div>
    )
  }

  const isFailShot = step.type === 'failure'

  function saveScreenshot() {
    if (!ssUrl) return
    const a = document.createElement('a')
    a.href = ssUrl
    a.download = `step-${step!.index + 1}.jpg`
    a.click()
  }

  return (
    <div ref={panelRef} style={{ flex: 1, overflowY: 'auto', padding: '24px 32px', background: 'var(--color-canvas)' }}>
      {ssUrl && (
        <div ref={shotRowRef} style={{ position: 'relative', marginBottom: 20 }}>
          <div
            ref={saveRef}
            style={
              saveLeft === null
                ? { width: 'fit-content', margin: '0 0 8px auto' }
                : { position: 'absolute', top: 0, left: saveLeft, transform: 'translateX(-50%)' }
            }
          >
            <Button small onClick={saveScreenshot} title="Save screenshot">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                <path d="M12 3v12m0 0-5-5m5 5 5-5M4 21h16" />
              </svg>
              Save JPG
            </Button>
          </div>
          <ScreenshotView image={ssUrl} isFailShot={isFailShot} onLoad={(w, h) => setNaturalSize({ w, h })}>
            <OverlayLayer
              nodes={nodes}
              naturalSize={naturalSize}
              selectedNodeId={selectedNodeId}
              hoveredNodeId={hoveredNodeId}
              onSelect={onSelectNode}
              onHover={onHoverNode}
            />
          </ScreenshotView>
        </div>
      )}

      <StepFields step={step} />
    </div>
  )
}

function StepFields({ step }: { step: Step }) {
  if (step.type === 'action') {
    const e = step.entry
    if (e.action === 'assert') {
      const pass = e.result === 'pass'
      return (
        <Section title="Assertion">
          <Field k="assertion" v={e.assertion} />
          <Field k="target" v={formatTarget(e.target)} />
          <Field k="result" v={e.result} highlight={!pass} pass={pass} />
          <Field k="at" v={`${e.ms}ms`} />
        </Section>
      )
    }
    if (e.action === 'visualAssert') {
      const pass = e.result === 'pass'
      return (
        <Section title="Visual Assertion">
          <Field k="snapshot" v={e.name} />
          <Field k="result" v={e.result} highlight={!pass} pass={pass} />
          {e.numDiff != null && <Field k="pixels" v={`${e.numDiff} differ (${e.diffPct}%)`} highlight />}
          {typeof e.diffDataUrl === 'string' && (
            <div style={{ margin: '10px auto 0', width: 'fit-content' }}>
              <img
                src={e.diffDataUrl}
                alt="pixel diff"
                style={{
                  display: 'block',
                  maxWidth: '100%',
                  maxHeight: 'min(72vh, 760px)',
                  borderRadius: 10,
                  border: '1px solid rgba(var(--color-fail-rgb),.4)',
                  boxShadow: 'var(--shadow-md)',
                }}
              />
            </div>
          )}
        </Section>
      )
    }
    return (
      <Section title="Action">
        <Field k="action" v={e.action} />
        {'scrollIntoView' in e && e.scrollIntoView ? <Field k="scrolled" v="scrolled into view" highlight /> : null}
        {'target' in e && e.target ? <Field k="target" v={formatTarget(e.target)} /> : null}
        {'text' in e && e.text ? <Field k="text" v={e.text} /> : null}
        {'direction' in e && e.direction ? <Field k="direction" v={e.direction} /> : null}
        {'from' in e && e.from ? <Field k="from" v={formatTarget(e.from)} /> : null}
        {'to' in e && e.to ? <Field k="to" v={formatTarget(e.to)} /> : null}
        {'durationMs' in e && e.durationMs != null ? <Field k="duration" v={`${e.durationMs}ms on device`} /> : null}
        <Field k="at" v={`${e.ms}ms`} />
      </Section>
    )
  }
  if (step.type === 'nav') {
    const e = step.entry
    return (
      <Section title="Navigation">
        <Field k="from" v={e.fromLabel ?? e.from} />
        <Field k="to" v={e.toLabel ?? e.to} />
        <Field k="at" v={`${e.ms}ms`} />
      </Section>
    )
  }
  if (step.type === 'perm') {
    const e = step.entry
    return (
      <Section title="Permission Dialog">
        <Field k="permission" v={e.permission} />
        <Field k="at" v={`${e.ms}ms`} />
      </Section>
    )
  }
  if (step.type === 'system') {
    const e = step.entry
    return (
      <Section title="Device">
        <Field k="action" v={e.action} />
        {e.detail !== undefined && <Field k="detail" v={e.detail} />}
        {e.durationMs !== undefined && <Field k="duration" v={`${e.durationMs}ms`} />}
        <Field k="at" v={`${e.ms}ms`} />
      </Section>
    )
  }
  if (step.type === 'net') {
    const e = step.entry
    return (
      <Section title="Request">
        <Field k="request" v={networkLabel(e)} />
        {e.traffic && <Field k="traffic" v={TRAFFIC[e.traffic]} />}
        {e.app && <Field k="app" v={e.otherApp ? `${e.app} (not the app under test)` : e.app} />}
        <Field
          k="response"
          v={
            e.failure === 'untrusted' ? "the app rejected tetrip's certificate" : (e.failure ?? String(e.status ?? ''))
          }
        />
        {!e.matched && <Field k="route" v="none matched - the test fails" />}
        <Field k="duration" v={`${e.durationMs}ms`} />
        {e.bytes !== undefined && <Field k="size" v={formatBytes(e.bytes)} />}
        {e.requestHeaders && <Field k="request headers" v={headerLines(e.requestHeaders)} />}
        {e.requestBody && <Field k="request body" v={e.requestBody} />}
        {e.responseHeaders && <Field k="response headers" v={headerLines(e.responseHeaders)} />}
        {e.responseBody && <Field k="response body" v={e.responseBody} />}
        {e.traffic !== 'test' && routeSnippet(e) && <Field k="as a route" v={routeSnippet(e)!} />}
        <Field k="at" v={`${e.ms}ms`} />
      </Section>
    )
  }
  return null
}

const TRAFFIC = {
  mocked: 'answered by a route',
  inspected: 'forwarded to the real server',
  passthrough: 'tunnelled to the real server, unread',
  test: 'sent by the test, not the app',
} as const

function headerLines(headers: Record<string, string>): string {
  return Object.entries(headers)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n')
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div
      style={{
        maxWidth: 760,
        margin: '0 auto 16px',
        background: 'var(--color-surface)',
        border: '1px solid var(--color-border)',
        borderRadius: 12,
        boxShadow: 'var(--shadow-sm)',
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          padding: '12px 16px',
          fontSize: 13,
          fontWeight: 600,
          color: 'var(--color-text-strong)',
          borderBottom: '1px solid var(--color-border)',
        }}
      >
        {title}
      </div>
      <div style={{ padding: '10px 16px 12px' }}>{children}</div>
    </div>
  )
}

function formatTarget(raw: string): string {
  const m = raw.match(/^locator\(\{\s*(\w+):\s*'((?:[^'\\]|\\.)*)'\s*\}\)$/)
  if (m) {
    const [, field, value] = m
    if (field === 'text' || field === 'name') return `getByText('${value}')`
    if (field === 'resourceId') return `getById('${value}')`
    if (field === 'contentDesc') return `getByContentDesc('${value}')`
  }
  return raw
}

function Field({ k, v, highlight, pass }: { k: string; v: string; highlight?: boolean; pass?: boolean }) {
  const color = pass ? 'var(--color-pass)' : highlight ? 'var(--color-warn)' : 'var(--color-text)'
  return (
    <div style={{ display: 'flex', gap: 12, padding: '4px 0', alignItems: 'baseline' }}>
      <span style={{ color: 'var(--color-muted)', width: 112, flexShrink: 0, fontSize: 12 }}>{k}</span>
      <span className="mono" style={{ fontSize: 12, wordBreak: 'break-all', whiteSpace: 'pre-wrap', color }}>
        {v}
      </span>
    </div>
  )
}
