import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { MockServer, NetworkEvent } from '../api/MockServer.js'
import { matchPattern, parsePattern } from '../api/Router.js'
import { describeRequests } from '../api/config.js'

describe('route patterns', () => {
  it('matches method, exact segments, params and a trailing wildcard', () => {
    expect(matchPattern(parsePattern('POST /login'), 'POST', '/login')).toEqual({})
    expect(matchPattern(parsePattern('POST /login'), 'GET', '/login')).toBeNull()
    expect(matchPattern(parsePattern('/login'), 'DELETE', '/login')).toEqual({})
    expect(matchPattern(parsePattern('GET /items/:id'), 'GET', '/items/3')).toEqual({ id: '3' })
    expect(matchPattern(parsePattern('GET /items/:id'), 'GET', '/items/3/reviews')).toBeNull()
    expect(matchPattern(parsePattern('GET /files/*'), 'GET', '/files/a/b.png')).toEqual({})
    expect(matchPattern(parsePattern('GET /items'), 'GET', '/items?page=2')).toEqual({})
  })

  it('matches the query parameters a pattern names and ignores the others', () => {
    const pattern = parsePattern('GET /items?page=2&sort=*')
    expect(matchPattern(pattern, 'GET', '/items', { page: '2', sort: 'new', lang: 'en' })).toEqual({})
    expect(matchPattern(pattern, 'GET', '/items', { page: '3', sort: 'new' })).toBeNull()
    expect(matchPattern(pattern, 'GET', '/items', { page: '2' })).toBeNull()
  })

  it('rejects specs that are not paths', () => {
    expect(() => parsePattern('login')).toThrow("expected 'METHOD /path'")
  })
})

describe('MockServer', () => {
  let mock: MockServer
  let events: NetworkEvent[]
  const url = (path: string) => `http://127.0.0.1:${mock.port}${path}`

  beforeEach(async () => {
    mock = await MockServer.start()
    events = []
    mock.onExchange = (e) => events.push(e)
  })
  afterEach(async () => {
    await mock.close()
  })

  it('answers with JSON and records the request', async () => {
    mock.route('POST /login', { status: 401, json: { error: 'invalid_credentials' } })
    const res = await fetch(url('/login?src=app'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer t' },
      body: JSON.stringify({ email: 'a@b.c' }),
    })
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'invalid_credentials' })

    const [req] = mock.requests()
    expect(req).toMatchObject({ method: 'POST', path: '/login', query: { src: 'app' }, status: 401, matched: true })
    expect(req!.headers.authorization).toBe('Bearer t')
    expect(req!.json()).toEqual({ email: 'a@b.c' })
    expect(events[0]).toMatchObject({ method: 'POST', path: '/login', status: 401, matched: true })
  })

  it('lets the newest matching route win and falls through when times run out', async () => {
    mock.route('GET /items', { json: ['ok'] })
    mock.route('GET /items', { status: 500 }, { times: 1 })
    expect((await fetch(url('/items'))).status).toBe(500)
    expect((await fetch(url('/items'))).status).toBe(200)
    expect((await fetch(url('/items'))).status).toBe(200)
  })

  it('passes params and query to handler functions', async () => {
    mock.route('GET /items/:id', (req) => ({ json: { id: req.params.id, page: req.query.page } }))
    expect(await (await fetch(url('/items/7?page=2'))).json()).toEqual({ id: '7', page: '2' })
  })

  it('answers unmatched requests with 501 and reports them', async () => {
    const res = await fetch(url('/nope'))
    expect(res.status).toBe(501)
    expect(mock.unmatched().map((r) => r.path)).toEqual(['/nope'])
    expect(describeRequests(mock.requests())).toContain('/nope   501 (no matching route)')
  })

  it('waits for past and future requests, each returned once', async () => {
    mock.route('GET /ping', {})
    await fetch(url('/ping'))
    const first = mock.waitForRequest('GET /ping')
    expect((await first.promise).path).toBe('/ping')

    const second = mock.waitForRequest('GET /ping')
    let resolved = false
    void second.promise.then(() => (resolved = true))
    await new Promise((r) => setTimeout(r, 50))
    expect(resolved).toBe(false)
    await fetch(url('/ping?n=2'))
    expect((await second.promise).query).toEqual({ n: '2' })
  })

  it('falls through to the next route when match() rejects a request', async () => {
    mock.route('POST /sync', { json: 'partial' })
    mock.route('POST /sync', { json: 'full' }, { match: (req) => (req.json() as { full: boolean }).full })
    const sync = async (full: boolean) =>
      (await fetch(url('/sync'), { method: 'POST', body: JSON.stringify({ full }) })).json()
    expect(await sync(true)).toBe('full')
    expect(await sync(false)).toBe('partial')
  })

  it('waits for a request matching a predicate and for its response', async () => {
    mock.route('GET /search', (req) => ({ json: [req.query.q] }))
    const wait = mock.waitForRequest('GET /search', (req) => req.query.q === 'dune')
    await fetch(url('/search?q=alien'))
    await fetch(url('/search?q=dune'))
    const req = await wait.promise
    expect(req.query.q).toBe('dune')
    const res = await req.response
    expect(res).toMatchObject({ status: 200, body: '["dune"]', request: req })
    expect(res?.json()).toEqual(['dune'])
  })

  it('records the status only once the answer is sent', async () => {
    mock.route('GET /slow', { delayMs: 100, json: {} })
    const wait = mock.waitForRequest('GET /slow')
    const done = fetch(url('/slow'))
    const req = await wait.promise
    expect(req.status).toBeUndefined()
    expect((await req.response)?.status).toBe(200)
    await done
  })

  it('resolves the response of a hanging route with null', async () => {
    mock.route('GET /stuck', { fail: 'hang' })
    const wait = mock.waitForRequest('GET /stuck')
    void fetch(url('/stuck'), { signal: AbortSignal.timeout(500) }).catch(() => {})
    expect(await (await wait.promise).response).toBeNull()
  })

  it('drops requests without recording them while quarantined', async () => {
    mock.route('GET /a', {})
    mock.quarantined = true
    await expect(fetch(url('/a'))).rejects.toThrow()
    expect(mock.requests()).toEqual([])
    expect(events[0]).toMatchObject({ path: '/a', failure: 'stray' })

    mock.quarantined = false
    expect((await fetch(url('/a'))).status).toBe(200)
  })

  it('simulates a dropped connection', async () => {
    mock.route('GET /flaky', { fail: 'disconnect' })
    await expect(fetch(url('/flaky'))).rejects.toThrow()
    expect(events[0]).toMatchObject({ path: '/flaky', failure: 'disconnect' })
  })

  it('applies latency and refuses everything while offline', async () => {
    mock.route('GET /slow', {})
    mock.setConditions({ latencyMs: 150 })
    const t0 = Date.now()
    await fetch(url('/slow'))
    expect(Date.now() - t0).toBeGreaterThanOrEqual(140)

    mock.setConditions({ offline: true, latencyMs: 0 })
    await expect(fetch(url('/slow'))).rejects.toThrow()
  })

  it('clears routes, requests and conditions on reset', async () => {
    mock.route('GET /a', {})
    mock.setConditions({ offline: true })
    mock.reset()
    expect((await fetch(url('/a'))).status).toBe(501)
    expect(mock.requests()).toHaveLength(1)
  })
})
