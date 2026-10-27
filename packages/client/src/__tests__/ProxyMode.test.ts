import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import http from 'http'
import https from 'https'
import type { AddressInfo, Socket } from 'net'
import tls from 'tls'
import { mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { CertificateAuthority } from '../api/CertificateAuthority.js'
import { MockServer, NetworkEvent } from '../api/MockServer.js'
import { hostMatches, matchPattern, parsePattern } from '../api/Router.js'

describe('host patterns', () => {
  it('parses an optional host before the path', () => {
    expect(parsePattern('GET api.example.com/items/:id')).toMatchObject({ method: 'GET', host: 'api.example.com' })
    expect(parsePattern('GET /items').host).toBeUndefined()
    expect(() => parsePattern('GET api example/items')).toThrow('Invalid route')
  })

  it('matches hosts exactly, by subdomain wildcard, and with a port only when named', () => {
    expect(hostMatches('api.example.com', 'API.example.com')).toBe(true)
    expect(hostMatches('api.example.com', 'api.example.com:443')).toBe(true)
    expect(hostMatches('*.example.com', 'cdn.example.com')).toBe(true)
    expect(hostMatches('*.example.com', 'example.com')).toBe(false)
    expect(hostMatches('api.example.com:8443', 'api.example.com')).toBe(false)
    const pattern = parsePattern('GET api.example.com/items')
    expect(matchPattern(pattern, 'GET', '/items', {}, 'api.example.com')).toEqual({})
    expect(matchPattern(pattern, 'GET', '/items', {}, 'other.example.com')).toBeNull()
  })
})

describe('MockServer in proxy mode', () => {
  let home: string
  let ca: CertificateAuthority
  let caPem: string
  let upstream: http.Server
  let upstreamHost: string
  let mock: MockServer
  let events: NetworkEvent[]

  beforeAll(async () => {
    home = mkdtempSync(join(tmpdir(), 'moblight-ca-'))
    process.env.MOBLIGHT_HOME = home
    ca = await CertificateAuthority.load()
    caPem = readFileSync(CertificateAuthority.certificatePath, 'utf8')
    // A "real server" for the hosts moblight does not answer itself.
    upstream = http.createServer((req, res) => res.end(`upstream ${req.method} ${req.url}`))
    await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r))
    upstreamHost = `127.0.0.1:${(upstream.address() as AddressInfo).port}`
  })
  afterAll(async () => {
    await new Promise<void>((r) => upstream.close(() => r()))
    delete process.env.MOBLIGHT_HOME
    rmSync(home, { recursive: true, force: true })
  })

  beforeEach(async () => {
    mock = await MockServer.start({ hosts: ['api.example.com'], inspect: ['127.0.0.1'], ca })
    events = []
    mock.onExchange = (e) => events.push(e)
  })
  afterEach(async () => {
    await mock.close()
  })

  /** Opens a CONNECT tunnel through the mock server, as the device's HTTP stack does for HTTPS. */
  function tunnel(target: string): Promise<Socket> {
    return new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: mock.port, method: 'CONNECT', path: target })
      req.on('connect', (_res, socket) => resolve(socket))
      req.on('error', reject)
      req.end()
    })
  }

  async function httpsVia(
    host: string,
    path: string,
    init: { method?: string; headers?: Record<string, string>; body?: string } = {}
  ) {
    const socket = await tunnel(`${host}:443`)
    return new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = https.request(
        {
          host,
          path,
          method: init.method ?? 'GET',
          headers: init.headers,
          createConnection: () => tls.connect({ socket, servername: host, ca: caPem }),
        },
        (res) => {
          let body = ''
          res.on('data', (c) => (body += c))
          res.on('end', () => resolve({ status: res.statusCode!, body }))
        }
      )
      req.on('error', reject)
      req.end(init.body)
    })
  }

  it('decrypts a mocked host and answers from its routes', async () => {
    mock.route('POST api.example.com/login', { json: { token: 't' } })
    const res = await httpsVia('api.example.com', '/login', {
      method: 'POST',
      headers: { authorization: 'Bearer secret', 'content-type': 'application/json' },
      body: '{"email":"a@b.c"}',
    })
    expect(res).toEqual({ status: 200, body: '{"token":"t"}' })
    const [req] = mock.requests()
    expect(req).toMatchObject({
      method: 'POST',
      host: 'api.example.com',
      scheme: 'https',
      path: '/login',
      matched: true,
    })
    expect(events[0]).toMatchObject({ host: 'api.example.com', traffic: 'mocked', status: 200, bytes: 13 })
    expect(events[0]!.requestHeaders!.authorization).toBe('••••••')
  })

  it('answers path-only routes for the configured hosts, and fails requests no route matches', async () => {
    mock.route('GET /items', { json: [] })
    expect((await httpsVia('api.example.com', '/items')).status).toBe(200)
    expect((await httpsVia('api.example.com', '/nope')).status).toBe(501)
    expect(mock.unmatched().map((r) => `${r.host}${r.path}`)).toEqual(['api.example.com/nope'])
  })

  it('decrypts a host a route names, even when it is not in api.proxy.hosts', async () => {
    mock.route('GET cdn.example.org/config', { json: { on: true } })
    expect(await httpsVia('cdn.example.org', '/config')).toEqual({ status: 200, body: '{"on":true}' })
  })

  it('tunnels other hosts through unread', async () => {
    const other = await MockServer.start({ hosts: ['api.example.com'], inspect: [], ca })
    const seen: NetworkEvent[] = []
    other.onExchange = (e) => seen.push(e)
    try {
      const socket = await new Promise<Socket>((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port: other.port, method: 'CONNECT', path: upstreamHost })
        req.on('connect', (_res, s) => resolve(s))
        req.on('error', reject)
        req.end()
      })
      socket.write('GET /real HTTP/1.0\r\n\r\n')
      const reply = await new Promise<string>((resolve) => {
        let data = ''
        socket.on('data', (c) => (data += c))
        socket.on('end', () => resolve(data))
      })
      expect(reply).toContain('upstream GET /real')
      expect(other.requests()).toEqual([])
      expect(seen[0]).toMatchObject({ method: 'CONNECT', host: upstreamHost, traffic: 'passthrough' })
    } finally {
      await other.close()
    }
  })

  it('forwards an inspected host to the real server and records it with its content', async () => {
    const res = await new Promise<string>((resolve, reject) => {
      // A plain-HTTP request through the proxy: absolute URL in the request line.
      const req = http.request(
        {
          host: '127.0.0.1',
          port: mock.port,
          path: `http://${upstreamHost}/feed?x=1`,
          headers: { host: upstreamHost },
        },
        (r) => {
          let body = ''
          r.on('data', (c) => (body += c))
          r.on('end', () => resolve(body))
        }
      )
      req.on('error', reject)
      req.end()
    })
    expect(res).toBe('upstream GET /feed?x=1')
    expect(mock.requests()[0]).toMatchObject({
      host: upstreamHost,
      path: '/feed',
      query: { x: '1' },
      matched: true,
      status: 200,
    })
    expect(events[0]).toMatchObject({ traffic: 'inspected', status: 200, responseBody: 'upstream GET /feed?x=1' })
  })
})
