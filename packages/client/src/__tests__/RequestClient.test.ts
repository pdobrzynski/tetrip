import { describe, it, expect as vitestExpect, beforeAll, afterAll } from 'vitest'
import http from 'http'
import type { AddressInfo } from 'net'
import { RequestClient } from '../api/RequestClient.js'
import type { NetworkEvent } from '../api/MockServer.js'
import { expect } from '../expect.js'

type Seen = { method: string; url: string; headers: http.IncomingHttpHeaders; body: string }

describe('RequestClient', () => {
  let server: http.Server
  let base: string
  let seen: Seen[]

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (c: Buffer) => chunks.push(c))
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8')
        seen.push({ method: req.method!, url: req.url!, headers: req.headers, body })
        const path = req.url!.replace(/^\/api/, '')
        if (path.startsWith('/slow')) return setTimeout(() => res.end('late'), 500)
        if (path.startsWith('/broken')) {
          res.writeHead(500, { 'content-type': 'application/json' })
          return res.end('{"error":"db down"}')
        }
        if (path.startsWith('/text')) return res.end('plain')
        res.writeHead(200, { 'content-type': 'application/json', 'x-request-id': 'r-1' })
        res.end(JSON.stringify({ title: 'Dune', author: { name: 'Frank Herbert', born: 1920 }, tags: ['sf'] }))
      })
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  afterAll(() => new Promise<void>((r) => server.close(() => r())))

  function client(config: ConstructorParameters<typeof RequestClient>[0] = {}) {
    seen = []
    const events: NetworkEvent[] = []
    return { request: new RequestClient({ baseUrl: `${base}/api/`, ...config }, (e) => events.push(e)), events }
  }

  it('sends to the base URL with query and default headers, and records the exchange', async () => {
    const { request, events } = client({ headers: { Authorization: 'Bearer t', 'x-client': 'tests' } })
    const res = await request.get('/items', { query: { page: 2, q: 'dune' }, headers: { 'x-client': 'override' } })

    vitestExpect(seen[0]).toMatchObject({ method: 'GET', url: '/api/items?page=2&q=dune' })
    vitestExpect(seen[0]!.headers).toMatchObject({ authorization: 'Bearer t', 'x-client': 'override' })
    vitestExpect(res.status).toBe(200)
    vitestExpect(res.ok).toBe(true)
    vitestExpect(res.headers['x-request-id']).toBe('r-1')
    vitestExpect(res.json()).toMatchObject({ title: 'Dune' })
    vitestExpect(res.request).toMatchObject({ method: 'GET', url: `${base}/api/items?page=2&q=dune` })

    vitestExpect(events).toHaveLength(1)
    vitestExpect(events[0]).toMatchObject({
      method: 'GET',
      path: '/api/items',
      query: '?page=2&q=dune',
      traffic: 'test',
      matched: true,
      status: 200,
    })
    vitestExpect(events[0]!.requestHeaders!.authorization).toBe('••••••')
    vitestExpect(events[0]!.responseBody).toContain('Dune')
  })

  it('encodes json, form and multipart bodies', async () => {
    const { request, events } = client()
    await request.post('/items', { json: { title: 'Dune' } })
    await request.post('/login', { form: { user: 'a', remember: true } })
    await request.post('/upload', {
      multipart: { note: 'cover', file: { name: 'cover.png', mimeType: 'image/png', buffer: Buffer.from([1, 2, 3]) } },
    })

    vitestExpect(seen[0]!.headers['content-type']).toBe('application/json')
    vitestExpect(seen[0]!.body).toBe('{"title":"Dune"}')
    vitestExpect(seen[1]!.headers['content-type']).toBe('application/x-www-form-urlencoded')
    vitestExpect(seen[1]!.body).toBe('user=a&remember=true')
    vitestExpect(seen[2]!.headers['content-type']).toMatch(/^multipart\/form-data; boundary=/)
    vitestExpect(seen[2]!.body).toContain('filename="cover.png"')
    vitestExpect(events[2]!.requestBody).toBe('[multipart] note=cover&file=<file cover.png, 3 B>')
  })

  it('takes full URLs as they are and refuses a relative one without a base URL', async () => {
    const { request } = client({ baseUrl: undefined })
    vitestExpect((await request.get(`${base}/text`)).text()).toBe('plain')
    await vitestExpect(request.get('/items')).rejects.toThrow("'/items' is relative and no base URL is set")
  })

  it('derives clients with merged defaults', async () => {
    const { request } = client({ headers: { 'x-client': 'tests' } })
    await request.with({ headers: { authorization: 'Bearer t' } }).get('/items')
    vitestExpect(seen[0]!.headers).toMatchObject({ 'x-client': 'tests', authorization: 'Bearer t' })
  })

  it('names the request when it fails or times out', async () => {
    const { request, events } = client()
    await vitestExpect(request.get('/slow', { timeout: 100 })).rejects.toThrow(
      `GET ${base}/api/slow: timed out after 100ms`
    )
    vitestExpect(events[0]).toMatchObject({ path: '/api/slow', failure: 'timed out after 100ms' })

    const freed = http.createServer()
    await new Promise<void>((r) => freed.listen(0, '127.0.0.1', r))
    const port = (freed.address() as AddressInfo).port
    await new Promise<void>((r) => freed.close(() => r()))
    const closed = new RequestClient({ baseUrl: `http://127.0.0.1:${port}` })
    await vitestExpect(closed.get('/x')).rejects.toThrow(`GET http://127.0.0.1:${port}/x: connect ECONNREFUSED`)
  })

  it('throws on a non-2xx status only with failOnStatus', async () => {
    const { request } = client()
    vitestExpect((await request.get('/broken')).status).toBe(500)
    await vitestExpect(request.get('/broken', { failOnStatus: true })).rejects.toThrow(
      /500 Internal Server Error\n\{"error":"db down"\}/
    )
  })

  describe('expect(response)', () => {
    it('checks status, headers and JSON', async () => {
      const { request } = client()
      const res = await request.get('/items')
      expect(res).toBeOK()
      expect(res).toHaveStatus(200)
      expect(res).not.toHaveStatus(404)
      expect(res).toHaveHeader('X-Request-Id', 'r-1')
      expect(res).toHaveHeader('content-type', /json/)
      expect(res).not.toHaveHeader('x-missing')
      expect(res).toHaveJSON({ title: 'Dune', author: { name: 'Frank Herbert' } })
      expect(res).not.toHaveJSON({ title: 'Alien' })
    })

    it('fails with the request, status and body', async () => {
      const { request } = client()
      const broken = await request.get('/broken')
      vitestExpect(() => expect(broken).toBeOK()).toThrow(
        `expect(response).toBeOK()\n\nGET ${base}/api/broken -> 500 Internal Server Error\nBody: {"error":"db down"}`
      )
      const res = await request.get('/items')
      vitestExpect(() => expect(res).toHaveHeader('x-request-id', 'r-2')).toThrow('x-request-id: r-1')
      vitestExpect(() => expect(res).toHaveJSON({ author: { born: 1921 } })).toThrow('toHaveJSON(…)')
      const text = await request.get('/text')
      vitestExpect(() => expect(text).toHaveJSON({})).toThrow('the body is not JSON')
    })
  })
})
