import { useEffect, useMemo, useRef, useState } from 'react'
import type { LiveNetworkEntry } from '../core/ws-live-adapter'
import { formatBytes, networkLabel, routeSnippet } from '../api'

type Props = {
  entries: LiveNetworkEntry[]
  /** Hosts serve decrypts; others show by host only. */
  inspect: string[]
  /** serve --app / TETRIP_APP: the panel starts with this app's requests only. */
  app: string | null
  onClear: () => void
}

/** Whether `entry` came from `app` - its tag may list several packages sharing one uid. */
function fromApp(entry: LiveNetworkEntry, app: string): boolean {
  return entry.app?.split(',').includes(app) ?? false
}

type TrafficFilter = 'all' | 'decrypted' | 'no-passthrough'
type DetailTab = 'headers' | 'payload' | 'response'

/** The device's requests as they happen - `tetrip serve`'s network panel. */
export default function NetworkPanel({ entries, inspect, app, onClear }: Props) {
  const [text, setText] = useState('')
  const [appOnly, setAppOnly] = useState(app !== null)
  const [traffic, setTraffic] = useState<TrafficFilter>('all')
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const stickToBottom = useRef(true)

  const shown = useMemo(() => {
    const needle = text.trim().toLowerCase()
    return entries.filter((e) => {
      if (app && appOnly && !fromApp(e, app)) return false
      if (traffic === 'decrypted' && e.traffic === 'passthrough') return false
      if (traffic === 'no-passthrough' && e.traffic === 'passthrough') return false
      if (traffic === 'decrypted' && e.method === 'CONNECT' && e.failure !== 'untrusted') return false
      return !needle || `${e.method} ${e.host ?? ''}${e.path}${e.query ?? ''}`.toLowerCase().includes(needle)
    })
  }, [entries, text, traffic, app, appOnly])

  // Follow new requests while scrolled to the bottom, as DevTools does.
  useEffect(() => {
    const el = listRef.current
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight
  }, [shown.length])

  const selected = entries.find((e) => e.id === selectedId) ?? null
  const first = shown[0]?.at ?? 0
  const span = Math.max(1, ...shown.map((e) => e.at + e.durationMs - first))

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '5px 12px',
          borderBottom: '1px solid var(--color-border)',
          flexShrink: 0,
        }}
      >
        <span style={{ fontWeight: 600, fontSize: 12 }}>Network</span>
        <span style={{ color: 'var(--color-muted)', fontSize: 11 }}>
          {shown.length === entries.length ? entries.length : `${shown.length} / ${entries.length}`} requests
        </span>
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Filter host or path"
          style={{
            fontSize: 11,
            padding: '2px 6px',
            width: 180,
            background: 'var(--color-bg)',
            color: 'var(--color-text)',
            border: '1px solid var(--color-border)',
            borderRadius: 3,
          }}
        />
        {app && (
          <select
            value={appOnly ? 'app' : 'all'}
            onChange={(e) => setAppOnly(e.target.value === 'app')}
            style={selectStyle}
            title="Other apps' requests still reach the internet - they are only hidden"
          >
            <option value="app">{app}</option>
            <option value="all">all apps</option>
          </select>
        )}
        <select value={traffic} onChange={(e) => setTraffic(e.target.value as TrafficFilter)} style={selectStyle}>
          <option value="all">all traffic</option>
          <option value="no-passthrough">hide passthrough</option>
          <option value="decrypted">decrypted only</option>
        </select>
        <button onClick={onClear} style={buttonStyle}>
          Clear
        </button>
        <span style={{ marginLeft: 'auto', color: 'var(--color-muted)', fontSize: 11 }}>
          {inspect.length ? `decrypting ${inspect.join(', ')}` : 'no hosts decrypted - serve --inspect <host>'}
        </span>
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
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11, tableLayout: 'fixed' }}>
            <colgroup>
              <col style={{ width: 56 }} />
              <col />
              <col style={{ width: 150 }} />
              <col style={{ width: 84 }} />
              <col style={{ width: 70 }} />
              <col style={{ width: 64 }} />
              <col style={{ width: 120 }} />
            </colgroup>
            <thead>
              <tr style={{ position: 'sticky', top: 0, background: 'var(--color-surface)', zIndex: 1 }}>
                {['Status', 'Request', 'App', 'Traffic', 'Size', 'Time', 'Waterfall'].map((h) => (
                  <th key={h} style={headStyle}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((e) => {
                const isSelected = e.id === selectedId
                const failed = e.failure !== undefined || !e.matched || (e.status ?? 0) >= 400
                return (
                  <tr
                    key={e.id}
                    onClick={() => setSelectedId(e.id)}
                    style={{
                      cursor: 'pointer',
                      background: isSelected ? 'rgba(var(--color-accent-rgb),0.18)' : 'transparent',
                      color: failed
                        ? 'var(--color-fail)'
                        : e.traffic === 'passthrough'
                          ? 'var(--color-muted)'
                          : undefined,
                    }}
                  >
                    <td style={cellStyle}>{statusText(e)}</td>
                    <td style={{ ...cellStyle, fontFamily: 'monospace' }} title={networkLabel(e) + (e.query ?? '')}>
                      {networkLabel(e)}
                      <span style={{ color: 'var(--color-muted)' }}>{e.query ?? ''}</span>
                    </td>
                    <td style={cellStyle} title={e.app ?? 'unknown - several apps connected at once'}>
                      {e.app ?? '?'}
                    </td>
                    <td style={cellStyle}>{e.traffic ?? 'mocked'}</td>
                    <td style={cellStyle}>{e.bytes !== undefined ? formatBytes(e.bytes) : ''}</td>
                    <td style={cellStyle}>{e.method === 'CONNECT' ? '' : `${e.durationMs} ms`}</td>
                    <td style={cellStyle}>
                      <div style={{ position: 'relative', height: 6 }}>
                        <div
                          style={{
                            position: 'absolute',
                            left: `${((e.at - first) / span) * 100}%`,
                            width: `${Math.max(1, (e.durationMs / span) * 100)}%`,
                            minWidth: 2,
                            height: '100%',
                            borderRadius: 2,
                            background: failed ? 'var(--color-fail)' : 'var(--color-accent)',
                          }}
                        />
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {entries.length === 0 && (
            <div style={{ padding: 16, color: 'var(--color-muted)', fontSize: 11 }}>
              Waiting for requests - use the app on the device.
            </div>
          )}
        </div>

        {selected && <NetworkDetail entry={selected} onClose={() => setSelectedId(null)} />}
      </div>
    </div>
  )
}

function NetworkDetail({ entry: e, onClose }: { entry: LiveNetworkEntry; onClose: () => void }) {
  const [tab, setTab] = useState<DetailTab>('headers')
  const [copied, setCopied] = useState(false)
  const snippet = routeSnippet(e)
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
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', borderBottom: '1px solid var(--color-border)' }}>
        <button onClick={onClose} style={{ ...tabStyle(false), padding: '4px 8px' }} title="Close">
          ✕
        </button>
        {(['headers', 'payload', 'response'] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)} style={tabStyle(tab === t)}>
            {t[0]!.toUpperCase() + t.slice(1)}
          </button>
        ))}
        <button
          onClick={copy}
          disabled={!snippet}
          title={snippet ? 'Copy a device.route() call that answers like this response' : 'No response to copy'}
          style={{ ...buttonStyle, marginLeft: 'auto', marginRight: 8, opacity: snippet ? 1 : 0.4 }}
        >
          {copied ? 'Copied' : 'Copy as route'}
        </button>
      </div>
      <div style={{ flex: 1, overflow: 'auto', padding: '8px 12px', fontSize: 11 }}>
        {tab === 'headers' && (
          <>
            <Block title="General">
              <Line k="Request" v={`${networkLabel(e)}${e.query ?? ''}`} />
              <Line k="Status" v={statusText(e)} />
              <Line k="App" v={e.app ?? 'unknown (several apps connected at once)'} />
              <Line k="Traffic" v={TRAFFIC[e.traffic ?? 'mocked']} />
              {e.method !== 'CONNECT' && <Line k="Duration" v={`${e.durationMs} ms`} />}
              {e.bytes !== undefined && <Line k="Size" v={formatBytes(e.bytes)} />}
            </Block>
            {e.responseHeaders && <HeaderBlock title="Response headers" headers={e.responseHeaders} />}
            {e.requestHeaders && <HeaderBlock title="Request headers" headers={e.requestHeaders} />}
            {e.traffic === 'passthrough' && (
              <p style={{ color: 'var(--color-muted)', marginTop: 8 }}>
                Tunnelled unread. To see this host's requests, restart serve with --inspect{' '}
                {e.host?.replace(/:443$/, '')} (the app must trust tetrip's CA).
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

function statusText(e: LiveNetworkEntry): string {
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
    <pre style={{ fontFamily: 'monospace', whiteSpace: 'pre-wrap', wordBreak: 'break-all', margin: 0 }}>{pretty}</pre>
  )
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 10 }}>
      <div style={{ fontWeight: 600, marginBottom: 3 }}>{title}</div>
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
    <div style={{ display: 'flex', gap: 8, padding: '1px 0' }}>
      <span style={{ color: 'var(--color-muted)', minWidth: 120, flexShrink: 0 }}>{k}</span>
      <span style={{ fontFamily: 'monospace', wordBreak: 'break-all' }}>{v}</span>
    </div>
  )
}

const headStyle: React.CSSProperties = {
  textAlign: 'left',
  fontWeight: 600,
  padding: '4px 8px',
  borderBottom: '1px solid var(--color-border)',
  color: 'var(--color-muted)',
}

const cellStyle: React.CSSProperties = {
  padding: '3px 8px',
  borderBottom: '1px solid var(--color-border)',
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
}

const selectStyle: React.CSSProperties = {
  fontSize: 11,
  background: 'transparent',
  color: 'var(--color-muted)',
  border: '1px solid var(--color-border)',
  borderRadius: 3,
}

const buttonStyle: React.CSSProperties = {
  fontSize: 11,
  padding: '2px 8px',
  background: 'transparent',
  color: 'var(--color-muted)',
  border: '1px solid var(--color-border)',
  borderRadius: 3,
  cursor: 'pointer',
}

function tabStyle(active: boolean): React.CSSProperties {
  return {
    fontSize: 11,
    padding: '5px 10px',
    background: 'transparent',
    border: 'none',
    borderBottom: active ? '2px solid var(--color-accent)' : '2px solid transparent',
    color: active ? 'var(--color-text)' : 'var(--color-muted)',
    cursor: 'pointer',
  }
}
