import http from 'http'
import type { AddressInfo } from 'net'

type Item = { id: number; title: string }

/**
 * A small in-memory items API for the API-testing examples, so they run
 * without the internet. Same shapes as testapp: `POST /login` -> `{ token }`,
 * `GET /items?page=N` -> `{ items, hasMore }`, 3 per page.
 */
export class ItemsBackend {
  private items: Item[] = []
  private nextId = 1
  private sessions = 0
  private readonly server = http.createServer((req, res) => this.handle(req, res))

  get url(): string {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`
  }

  async start(): Promise<this> {
    await new Promise<void>((r) => this.server.listen(0, '127.0.0.1', r))
    return this
  }

  stop(): Promise<void> {
    return new Promise((r) => this.server.close(() => r()))
  }

  reset(): void {
    this.items = []
    this.nextId = 1
  }

  private handle(req: http.IncomingMessage, res: http.ServerResponse): void {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      const url = new URL(req.url!, this.url)
      const send = (status: number, body?: unknown) => {
        res.writeHead(status, body === undefined ? {} : { 'content-type': 'application/json' })
        res.end(body === undefined ? undefined : JSON.stringify(body))
      }
      const id = /^\/items\/(\d+)$/.exec(url.pathname)?.[1]

      if (req.method === 'POST' && url.pathname === '/login') {
        let body: { email?: unknown; password?: unknown } = {}
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        } catch {}
        if (body.email !== 'user@tetrip.test' || body.password !== 'password123') {
          return send(401, { error: 'invalid_credentials' })
        }
        return send(200, { token: `session-${++this.sessions}` })
      }

      if (req.method === 'GET' && url.pathname === '/items') {
        const page = Number(url.searchParams.get('page') ?? '1')
        const items = this.items.slice((page - 1) * 3, page * 3)
        return send(200, { items, hasMore: page * 3 < this.items.length })
      }
      if (req.method === 'POST' && url.pathname === '/items') {
        let title: unknown
        try {
          title = (JSON.parse(Buffer.concat(chunks).toString('utf8')) as { title?: unknown }).title
        } catch {}
        if (typeof title !== 'string' || !title.trim()) return send(400, { error: 'title_required' })
        const item = { id: this.nextId++, title }
        this.items.push(item)
        res.setHeader('location', `/items/${item.id}`)
        return send(201, item)
      }
      if (id && req.method === 'GET') {
        const item = this.items.find((i) => i.id === Number(id))
        return item ? send(200, item) : send(404, { error: 'not_found' })
      }
      if (id && req.method === 'DELETE') {
        const before = this.items.length
        this.items = this.items.filter((i) => i.id !== Number(id))
        return send(this.items.length < before ? 204 : 404)
      }
      send(404, { error: 'not_found' })
    })
  }
}
