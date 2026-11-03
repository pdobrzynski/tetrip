import { useState } from 'react'
import type { Step } from '../types'
import { formatBytes, networkLabel, routeSnippet } from '../api'
import type { UINode } from '../core/adapter'
import ScreenshotView from './ScreenshotView'
import OverlayLayer from './OverlayLayer'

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
        }}
      >
        Select a step
      </div>
    )
  }

  const ssUrl = step.ssUrl ?? lastSsUrl
  const isFailShot = step.type === 'failure' || (!step.ssUrl && !!lastSsUrl)

  function saveScreenshot() {
    if (!ssUrl) return
    const a = document.createElement('a')
    a.href = ssUrl
    a.download = `step-${step!.index + 1}.jpg`
    a.click()
  }

  return (
    <div style={{ flex: 1, overflowY: 'auto', padding: '20px 32px' }}>
      {ssUrl && (
        <div style={{ position: 'relative' }}>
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
          <button
            onClick={saveScreenshot}
            title="Save screenshot"
            style={{
              position: 'absolute',
              top: 8,
              right: 8,
              padding: '3px 8px',
              fontSize: 12,
              background: 'rgba(var(--color-bg-rgb),0.75)',
              color: 'var(--color-text)',
              border: '1px solid var(--color-border)',
              borderRadius: 3,
              cursor: 'pointer',
              backdropFilter: 'blur(4px)',
            }}
          >
            Save JPG
          </button>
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
                  borderRadius: 6,
                  border: '1px solid rgba(var(--color-fail-rgb),.4)',
                  boxShadow: '0 0 16px rgba(var(--color-fail-rgb),.2)',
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
            e.failure === 'untrusted'
              ? "the app rejected tetrip's certificate"
              : (e.failure ?? String(e.status ?? ''))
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
    <div style={{ marginBottom: 14 }}>
      <div
        style={{
          fontSize: 10,
          fontWeight: 700,
          textTransform: 'uppercase',
          letterSpacing: '.07em',
          color: 'var(--color-muted)',
          marginBottom: 6,
        }}
      >
        {title}
      </div>
      <div
        style={{
          background: 'var(--color-surface)',
          border: '1px solid var(--color-border)',
          borderRadius: 6,
          padding: '8px 12px',
        }}
      >
        {children}
      </div>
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
    <div style={{ display: 'flex', gap: 10, padding: '2px 0', alignItems: 'baseline' }}>
      <span style={{ color: 'var(--color-muted)', minWidth: 72, flexShrink: 0, fontSize: 11 }}>{k}</span>
      <span style={{ fontFamily: 'monospace', fontSize: 11, wordBreak: 'break-all', whiteSpace: 'pre-wrap', color }}>
        {v}
      </span>
    </div>
  )
}
