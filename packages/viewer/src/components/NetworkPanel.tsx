import { useEffect, useMemo, useRef, useState } from 'react'
import type { NetworkTraceEntry } from '../types'
import { formatBytes, networkLabel, routeSnippet } from '../api'
import { Button, Dot, Pill, Tab, Tabs } from './ui'

/** One exchange in the panel: a trace entry's fields, with an id and a start time. */
export type NetworkRow = Omit<NetworkTraceEntry, 'ms' | 'kind' | 'at'> & {
  id: number
  /** Start time in ms; only differences matter (serve sends epoch ms, a trace ms since the test began). */
  at: number
}

type Props = {
  entries: NetworkRow[]
  /** Shown while there are no entries. */
  empty: string
  /** `tetrip serve`: follows new requests and shows the decrypted hosts and a Clear button. */
  live?: {
    /** Hosts serve decrypts; others show by host only. */
    inspect: string[]
    onClear: () => void
  }
  /** serve --app / TETRIP_APP: the panel starts with this app's requests only. */
  app?: string | null
  /** The row to select from outside, such as the trace step it belongs to. */
  selectedId?: number | null
  onSelect?: (id: number) => void
  /** A trace: the waterfall spans the whole test and marks the current step's time. */
  timeline?: { totalMs: number; cursorMs?: number }
  /** Shows a close button in the header. */
  onClose?: () => void
}

/** Whether `entry` came from `app` - its tag may list several packages sharing one uid. */
function fromApp(entry: NetworkRow, app: string): boolean {
  return entry.app?.split(',').includes(app) ?? false
}

type TrafficFilter = 'all' | 'decrypted' | 'no-passthrough' | 'no-other-apps' | 'test'
type DetailTab = 'headers' | 'payload' | 'response'

/** The requests of a `tetrip serve` session or of a recorded test. */
export default function NetworkPanel({
  entries,
  empty,
  live,
  app = null,
  selectedId: selectId,
  onSelect,
  timeline,
  onClose,
}: Props) {
  const [text, setText] = useState('')
  const [appOnly, setAppOnly] = useState(app !== null)
  const [traffic, setTraffic] = useState<TrafficFilter>('all')
  const [selectedId, setSelectedId] = useState<number | null>(selectId ?? null)
  const listRef = useRef<HTMLDivElement>(null)
  const selectedRef = useRef<HTMLTableRowElement>(null)
  const stickToBottom = useRef(live !== undefined)

  useEffect(() => {
    if (selectId != null) setSelectedId(selectId)
  }, [selectId])

  useEffect(() => {
    selectedRef.current?.scrollIntoView({ block: 'nearest' })
  }, [selectedId])

  const hasOtherApps = entries.some((e) => e.otherApp)
  const hasTestRequests = entries.some((e) => e.traffic === 'test')
  const hasApps = entries.some((e) => e.app)

  const shown = useMemo(() => {
    const needle = text.trim().toLowerCase()
    return entries.filter((e) => {
      if (app && appOnly && !fromApp(e, app)) return false
      if (traffic === 'decrypted' && e.traffic === 'passthrough') return false
      if (traffic === 'no-passthrough' && e.traffic === 'passthrough') return false
      if (traffic === 'decrypted' && e.method === 'CONNECT' && e.failure !== 'untrusted') return false
      if (traffic === 'no-other-apps' && e.otherApp) return false
      if (traffic === 'test' && e.traffic !== 'test') return false
      return !needle || `${e.method} ${e.host ?? ''}${e.path}${e.query ?? ''}`.toLowerCase().includes(needle)
    })
  }, [entries, text, traffic, app, appOnly])

  // Follow new requests while scrolled to the bottom, as DevTools does.
  useEffect(() => {
    const el = listRef.current
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight
  }, [shown.length])

  const selected = entries.find((e) => e.id === selectedId) ?? null
  const first = timeline ? 0 : (shown[0]?.at ?? 0)
  const span = Math.max(1, timeline?.totalMs ?? 0, ...shown.map((e) => e.at + e.durationMs - first))
  const cursor = timeline?.cursorMs !== undefined ? (timeline.cursorMs - first) / span : null
  // With a request open, the list keeps only what tells the rows apart, as DevTools does.
  const compact = selected !== null
  const columns: [string, number | undefined][] = compact
    ? [
        ['Status', 92],
        ['Request', undefined],
        ['Time', 80],
      ]
    : [
        ['Status', 92],
        ['Request', undefined],
        ...(hasApps ? [['App', 170] as [string, number]] : []),
        ['Traffic', 100],
        ['Type', 76],
        ['Size', 84],
        ['Time', 80],
        ['Waterfall', 160],
      ]
  const select = (id: number) => {
    setSelectedId(id)
    onSelect?.(id)
  }

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 8,
          padding: '10px 16px',
          borderBottom: '1px solid var(--color-border)',
          flexShrink: 0,
        }}
      >
        <span style={{ fontWeight: 600, fontSize: 14, color: 'var(--color-text-strong)' }}>Network</span>
        <span style={{ color: 'var(--color-muted)', fontSize: 12, marginRight: 8 }}>
          {shown.length === entries.length ? entries.length : `${shown.length} of ${entries.length}`} requests
        </span>
        <Pill small active={traffic === 'all'} onClick={() => setTraffic('all')}>
          All
        </Pill>
        <Pill small active={traffic === 'no-passthrough'} onClick={() => setTraffic('no-passthrough')}>
          Hide passthrough
        </Pill>
        <Pill small active={traffic === 'decrypted'} onClick={() => setTraffic('decrypted')}>
          Decrypted
        </Pill>
        {hasOtherApps && (
          <Pill small active={traffic === 'no-other-apps'} onClick={() => setTraffic('no-other-apps')}>
            Hide other apps
          </Pill>
        )}
        {hasTestRequests && (
          <Pill small active={traffic === 'test'} onClick={() => setTraffic('test')}>
            Test requests
          </Pill>
        )}
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
          {live && (
            <span style={{ color: 'var(--color-muted)', fontSize: 12 }}>
              {live.inspect.length
                ? `decrypting ${live.inspect.join(', ')}`
                : 'no hosts decrypted - serve --inspect <host>'}
            </span>
          )}
          {app && (
            <select
              className="t-select"
              value={appOnly ? 'app' : 'all'}
              onChange={(e) => setAppOnly(e.target.value === 'app')}
              title="Other apps' requests still reach the internet - they are only hidden"
            >
              <option value="app">{app}</option>
              <option value="all">All apps</option>
            </select>
          )}
          <input
            className="t-input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Filter host or path"
            style={{ width: 200, height: 30 }}
          />
          {live && (
            <Button small onClick={live.onClear}>
              Clear
            </Button>
          )}
          {onClose && (
            <Button small variant="ghost" icon onClick={onClose} title="Close">
              ✕
            </Button>
          )}
        </div>
      </div>

      <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
        <div
          ref={listRef}
          onScroll={(e) => {
            const el = e.currentTarget
            stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24
          }}
          style={{ flex: 1, overflow: 'auto', minWidth: 0 }}
        >
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, tableLayout: 'fixed' }}>
            <colgroup>
              {columns.map(([h, width]) => (
                <col key={h} style={width ? { width } : undefined} />
              ))}
            </colgroup>
            <thead>
              <tr style={{ position: 'sticky', top: 0, background: 'var(--color-surface)', zIndex: 2 }}>
                {columns.map(([h]) => (
                  <th key={h} style={headStyle}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((e) => {
                const isSelected = e.id === selectedId
                const failed = isFailed(e)
                return (
                  <tr
                    key={e.id}
                    ref={isSelected ? selectedRef : undefined}
                    className="t-row"
                    data-active={isSelected}
                    onClick={() => select(e.id)}
                    style={{ color: e.traffic === 'passthrough' ? 'var(--color-muted)' : undefined }}
                  >
                    <td style={cellStyle}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                        <Dot color={statusColor(e)} size={7} />
                        <span style={{ color: failed ? 'var(--color-fail)' : undefined, fontWeight: 500 }}>
                          {statusText(e)}
                        </span>
                      </span>
                    </td>
                    <td
                      className="mono"
                      style={{ ...cellStyle, color: failed ? 'var(--color-fail)' : undefined }}
                      title={networkLabel(e) + (e.query ?? '')}
                    >
                      {networkLabel(e)}
                      <span style={{ color: 'var(--color-muted)' }}>{e.query ?? ''}</span>
                    </td>
                    {!compact && hasApps && (
                      <td
                        style={cellStyle}
                        title={e.app ?? (proxied(e) ? 'unknown - several apps connected at once' : '')}
                      >
                        {e.app ?? (proxied(e) ? '?' : '')}
                      </td>
                    )}
                    {!compact && <td style={cellStyle}>{e.traffic ?? 'mocked'}</td>}
                    {!compact && (
                      <td style={cellStyle} title={contentType(e.responseHeaders)}>
                        {shortType(e.responseHeaders)}
                      </td>
                    )}
                    {!compact && (
                      <td style={{ ...cellStyle, ...numStyle }}>{e.bytes !== undefined ? formatBytes(e.bytes) : ''}</td>
                    )}
                    <td style={{ ...cellStyle, ...numStyle }}>{e.method === 'CONNECT' ? '' : `${e.durationMs} ms`}</td>
                    {!compact && (
                      <td
                        style={{ ...cellStyle, position: 'relative' }}
                        title={timeline ? `started at ${e.at}ms` : undefined}
                      >
                        {cursor !== null && cursor >= 0 && cursor <= 1 && (
                          <div
                            style={{
                              position: 'absolute',
                              top: 0,
                              bottom: 0,
                              left: `calc(12px + (100% - 24px) * ${cursor})`,
                              width: 1,
                              background: 'var(--color-text-strong)',
                              opacity: 0.45,
                              zIndex: 1,
                            }}
                          />
                        )}
                        <div
                          style={{
                            position: 'relative',
                            height: 8,
                            borderRadius: 4,
                            background: 'var(--color-track)',
                          }}
                        >
                          <div
                            style={{
                              position: 'absolute',
                              left: `${((e.at - first) / span) * 100}%`,
                              width: `${Math.max(1, (e.durationMs / span) * 100)}%`,
                              minWidth: 3,
                              height: '100%',
                              borderRadius: 4,
                              background: failed ? 'var(--color-fail)' : 'var(--color-accent)',
                            }}
                          />
                        </div>
                      </td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
          {entries.length === 0 && (
            <div style={{ padding: '24px 16px', color: 'var(--color-muted)', fontSize: 12, textAlign: 'center' }}>
              {empty}
            </div>
          )}
        </div>

        {selected && <NetworkDetail entry={selected} live={live !== undefined} onClose={() => setSelectedId(null)} />}
      </div>
    </div>
  )
}

/** Sent through the proxy, where the sending app is known - or not, when several connected at once. */
function proxied(e: NetworkRow): boolean {
  return e.traffic === 'inspected' || e.traffic === 'passthrough'
}

function isFailed(e: NetworkRow): boolean {
  return e.failure !== undefined || !e.matched || (e.status ?? 0) >= 400
}

function statusColor(e: NetworkRow): string {
  if (isFailed(e)) return 'var(--color-fail)'
  if (e.method === 'CONNECT' || e.traffic === 'passthrough') return 'var(--color-muted)'
  if ((e.status ?? 0) >= 300) return 'var(--color-warn)'
  return 'var(--color-pass)'
}

function NetworkDetail({ entry: e, live, onClose }: { entry: NetworkRow; live: boolean; onClose: () => void }) {
  const [tab, setTab] = useState<DetailTab>('headers')
  const [copied, setCopied] = useState(false)
  const snippet = e.traffic === 'test' ? null : routeSnippet(e)
  useEffect(() => setCopied(false), [e.id])

  const copy = () => {
    if (!snippet) return
    void navigator.clipboard.writeText(snippet).then(() => setCopied(true))
  }

  return (
    <div
      style={{
        width: '45%',
        flexShrink: 0,
        borderLeft: '1px solid var(--color-border)',
        display: 'flex',
        flexDirection: 'column',
        minWidth: 0,
        background: 'var(--color-surface)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', borderBottom: '1px solid var(--color-border)' }}>
        <Tabs style={{ borderBottom: 'none', flex: 1 }}>
          {(['headers', 'payload', 'response'] as const).map((t) => (
            <Tab key={t} active={tab === t} onClick={() => setTab(t)}>
              {t[0]!.toUpperCase() + t.slice(1)}
            </Tab>
          ))}
        </Tabs>
        <Button
          small
          onClick={copy}
          disabled={!snippet}
          title={snippet ? 'Copy a device.route() call that answers like this response' : 'No response to copy'}
        >
          {copied ? 'Copied' : 'Copy as route'}
        </Button>
        <Button small variant="ghost" icon onClick={onClose} title="Close details" style={{ margin: '0 8px 0 4px' }}>
          ✕
        </Button>
      </div>
      <div style={{ flex: 1, overflow: 'auto', padding: '12px 16px', fontSize: 12 }}>
        {tab === 'headers' && (
          <>
            <Block title="General">
              <Line k="Request" v={`${networkLabel(e)}${e.query ?? ''}`} />
              <Line k="Status" v={statusText(e)} />
              {(e.app || proxied(e)) && (
                <Line
                  k="App"
                  v={
                    !e.app
                      ? 'unknown (several apps connected at once)'
                      : e.otherApp
                        ? `${e.app} (not the app under test)`
                        : e.app
                  }
                />
              )}
              <Line k="Traffic" v={TRAFFIC[e.traffic ?? 'mocked']} />
              {e.method !== 'CONNECT' && <Line k="Duration" v={`${e.durationMs} ms`} />}
              {e.bytes !== undefined && <Line k="Size" v={formatBytes(e.bytes)} />}
              {!e.matched && <Line k="Route" v={live ? 'none matched' : 'none matched - the test fails'} />}
            </Block>
            {e.responseHeaders && <HeaderBlock title="Response headers" headers={e.responseHeaders} />}
            {e.requestHeaders && <HeaderBlock title="Request headers" headers={e.requestHeaders} />}
            {e.traffic === 'passthrough' && (
              <p style={{ color: 'var(--color-muted)', marginTop: 8, lineHeight: 1.5 }}>
                Tunnelled unread. To see this host's requests,{' '}
                {live ? 'restart serve with --inspect' : 'add it to api.proxy.inspect:'} {e.host?.replace(/:443$/, '')}{' '}
                (the app must trust tetrip's CA).
              </p>
            )}
          </>
        )}
        {tab === 'payload' && <Body text={e.requestBody} empty="No request body." />}
        {tab === 'response' && <Body text={e.responseBody} empty="No response body recorded." />}
      </div>
    </div>
  )
}

const TRAFFIC = {
  mocked: 'answered by a route',
  inspected: 'decrypted and forwarded to the real server',
  passthrough: 'tunnelled to the real server, unread',
  test: 'sent by the test, not the app',
} as const

function contentType(headers: Record<string, string> | undefined): string {
  if (!headers) return ''
  const key = Object.keys(headers).find((k) => k.toLowerCase() === 'content-type')
  return key ? headers[key]! : ''
}

/** `application/json; charset=utf-8` → `json`, `application/problem+json` → `json` */
function shortType(headers: Record<string, string> | undefined): string {
  const mime = contentType(headers).split(';')[0]!.trim()
  const sub = mime.split('/')[1]
  return sub ? sub.replace(/^.*\+/, '') : mime
}

function statusText(e: NetworkRow): string {
  if (e.failure === 'untrusted') return 'cert ✕'
  if (e.failure) return e.failure
  if (e.method === 'CONNECT') return 'tunnel'
  return String(e.status ?? '')
}

function Body({ text, empty }: { text?: string; empty: string }) {
  if (!text) return <p style={{ color: 'var(--color-muted)' }}>{empty}</p>
  let pretty = text
  try {
    pretty = JSON.stringify(JSON.parse(text), null, 2)
  } catch {}
  return (
    <pre
      style={{
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-all',
        margin: 0,
        padding: '10px 12px',
        fontSize: 12,
        lineHeight: 1.5,
        background: 'var(--color-surface2)',
        border: '1px solid var(--color-border)',
        borderRadius: 8,
        color: 'var(--color-text-strong)',
      }}
    >
      {pretty}
    </pre>
  )
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <div style={{ fontWeight: 600, fontSize: 12, color: 'var(--color-text-strong)', marginBottom: 6 }}>{title}</div>
      {children}
    </div>
  )
}

function HeaderBlock({ title, headers }: { title: string; headers: Record<string, string> }) {
  return (
    <Block title={title}>
      {Object.entries(headers).map(([k, v]) => (
        <Line key={k} k={k} v={v} />
      ))}
    </Block>
  )
}

function Line({ k, v }: { k: string; v: string }) {
  return (
    <div style={{ display: 'flex', gap: 12, padding: '3px 0' }}>
      <span style={{ color: 'var(--color-muted)', width: 130, flexShrink: 0 }}>{k}</span>
      <span className="mono" style={{ wordBreak: 'break-all', color: 'var(--color-text-strong)' }}>
        {v}
      </span>
    </div>
  )
}

const headStyle: React.CSSProperties = {
  textAlign: 'left',
  fontWeight: 500,
  fontSize: 12,
  padding: '9px 12px',
  borderBottom: '1px solid var(--color-border)',
  color: 'var(--color-muted)',
  whiteSpace: 'nowrap',
}

const cellStyle: React.CSSProperties = {
  padding: '8px 12px',
  borderBottom: '1px solid var(--color-border)',
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
}

const numStyle: React.CSSProperties = { fontVariantNumeric: 'tabular-nums' }
