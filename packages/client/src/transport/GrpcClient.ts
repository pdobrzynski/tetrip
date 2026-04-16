import * as grpc from '@grpc/grpc-js'
import * as protoLoader from '@grpc/proto-loader'
import path from 'path'

const PROTO_PATH = path.resolve(__dirname, '../../../../proto/device.proto')

// ── Interact types ────────────────────────────────────────────────────────────
// Field names are snake_case to match the proto wire format (keepCase: true).

export interface QueryLocator {
  resource_id?:  string
  text?:         string
  content_desc?: string
  class_name?:   string
  name?:         string  // OR match: node.text OR node.content_desc
}

export interface InteractRequest {
  // target — set exactly one
  node_key?: string
  query?:    QueryLocator

  // action — set exactly one
  tap?:        boolean
  long_press?: boolean
  type_text?:  string
  clear_text?: boolean

  scroll_content?: { direction: string; distance_px?: number }  // content direction swipe
  swipe_finger?:   { direction: string; distance_px?: number }  // finger direction swipe

  scroll_into_view?: boolean  // scroll nearest container if node exists but isn't visible yet

  wait?: {
    wait_for_idle?:   boolean
    quiet_window_ms?: number
    timeout_ms?:      number
    conditions?: Array<{
      node_visible?: QueryLocator
      node_hidden?:  QueryLocator
    }>
  }
}

const packageDef = protoLoader.loadSync(PROTO_PATH, {
  keepCase: true,
  longs: String,
  enums: String,
  defaults: true,
  oneofs: true,
})

const protoDesc = grpc.loadPackageDefinition(packageDef) as any
const DeviceService = protoDesc.nova.DeviceService

export class GrpcClient {
  private client: any

  constructor(address: string) {
    this.client = new DeviceService(address, grpc.credentials.createInsecure())
  }

  waitReady(timeoutMs: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const deadline = new Date(Date.now() + timeoutMs)
      this.client.waitForReady(deadline, (err: Error | null) => {
        if (err) reject(err)
        else resolve()
      })
    })
  }

  tap(req: { x: number; y: number }): Promise<{ success: boolean; error: string }> {
    return this.unary('tap', req)
  }

  type(req: { text: string }): Promise<{ success: boolean; error: string }> {
    return this.unary('type', req)
  }

  typeIntoNth(req: { index: number; text: string }): Promise<{ success: boolean; error: string }> {
    return this.unary('typeIntoNth', req)
  }

  longPress(req: { x: number; y: number }): Promise<{ success: boolean; error: string }> {
    return this.unary('longPress', req)
  }

  goBack(): Promise<{ success: boolean; error: string }> {
    return this.unary('goBack', {})
  }

  hideKeyboard(): Promise<{ success: boolean; error: string }> {
    return this.unary('hideKeyboard', {})
  }

  swipe(req: { x1: number; y1: number; x2: number; y2: number; ms: number }): Promise<{ success: boolean; error: string }> {
    return this.unary('swipe', req)
  }

  screenshot(): Promise<{ jpeg: Buffer; width: number; height: number }> {
    return this.unary('screenshot', {})
  }

  getTree(): Promise<any> {
    return this.unary('getTree', {})
  }

  streamEvents(): grpc.ClientReadableStream<any> {
    return this.client.streamEvents({})
  }

  scroll(req: { node_key: string; forward: boolean }): Promise<{ success: boolean; error: string }> {
    return this.unary('scroll', req)
  }

  pressKey(req: { key: string }): Promise<{ success: boolean; error: string }> {
    return this.unary('pressKey', req)
  }

  clearText(req: { index: number }): Promise<{ success: boolean; error: string }> {
    return this.unary('clearText', req)
  }

  batchActions(req: { actions: object[] }): Promise<{
    success: boolean
    failed_at: number
    error: string
    results: Array<{ success: boolean; error: string }>
  }> {
    return this.unary('batchActions', req)
  }

  interact(req: InteractRequest): Promise<{ success: boolean; error: string }> {
    return this.unary('interact', req)
  }

  private unary<T>(method: string, req: object): Promise<T> {
    return new Promise((resolve, reject) => {
      this.client[method](req, (err: Error | null, res: T) => {
        if (err) reject(err)
        else resolve(res)
      })
    })
  }

  close(): void {
    this.client.close()
  }
}
