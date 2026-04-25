import * as grpc from '@grpc/grpc-js'
import { DeviceServiceClient as _GeneratedClient } from '../generated/device'
import type {
  ActionResult,
  TapRequest,
  TypeRequest,
  TypeIntoNthRequest,
  SwipeRequest,
  ScreenshotResult,
  ScrollRequest,
  PressKeyRequest,
  ClearTextRequest,
  BatchRequest,
  BatchResult,
  InteractRequest,
  InteractResult,
  UIEvent,
  AccessibilityTree as GeneratedTree,
} from '../generated/device'
import type { AccessibilityTree } from '../state/StateDetector'

// Re-export all message types so existing consumers need no import changes.
export type {
  ActionResult,
  QueryLocator,
  InteractRequest,
  InteractResult,
  BatchAction,
  BatchRequest,
  BatchResult,
  TapRequest,
  TypeRequest,
  SwipeRequest,
  ScreenshotResult,
} from '../generated/device'

type _Client = InstanceType<typeof _GeneratedClient>
type _CB<T> = (err: grpc.ServiceError | null, res: T) => void

export class GrpcClient {
  private readonly _client: _Client

  constructor(address: string) {
    this._client = new _GeneratedClient(address, grpc.credentials.createInsecure())
  }

  waitReady(timeoutMs: number): Promise<void> {
    return new Promise((resolve, reject) => {
      this._client.waitForReady(new Date(Date.now() + timeoutMs), (err) => {
        if (err) reject(err)
        else resolve()
      })
    })
  }

  tap(req: TapRequest): Promise<ActionResult> {
    return this._unary((cb) => this._client.tap(req, cb))
  }

  type(req: TypeRequest): Promise<ActionResult> {
    return this._unary((cb) => this._client.type(req, cb))
  }

  typeIntoNth(req: TypeIntoNthRequest): Promise<ActionResult> {
    return this._unary((cb) => this._client.typeIntoNth(req, cb))
  }

  longPress(req: TapRequest): Promise<ActionResult> {
    return this._unary((cb) => this._client.longPress(req, cb))
  }

  goBack(): Promise<ActionResult> {
    return this._unary((cb) => this._client.goBack({}, cb))
  }

  hideKeyboard(): Promise<ActionResult> {
    return this._unary((cb) => this._client.hideKeyboard({}, cb))
  }

  swipe(req: SwipeRequest): Promise<ActionResult> {
    return this._unary((cb) => this._client.swipe(req, cb))
  }

  screenshot(): Promise<ScreenshotResult> {
    return this._unary((cb) => this._client.screenshot({}, cb))
  }

  getTree(): Promise<AccessibilityTree> {
    return this._unary<GeneratedTree>((cb) => this._client.getTree({}, cb)).then(
      // The daemon always populates bounds; the generated type marks it
      // optional only because proto3 message fields can be absent in general.
      (t) => t as unknown as AccessibilityTree,
    )
  }

  streamEvents(): grpc.ClientReadableStream<UIEvent> {
    return this._client.streamEvents({})
  }

  scroll(req: ScrollRequest): Promise<ActionResult> {
    return this._unary((cb) => this._client.scroll(req, cb))
  }

  pressKey(req: PressKeyRequest): Promise<ActionResult> {
    return this._unary((cb) => this._client.pressKey(req, cb))
  }

  clearText(req: ClearTextRequest): Promise<ActionResult> {
    return this._unary((cb) => this._client.clearText(req, cb))
  }

  batchActions(req: BatchRequest): Promise<BatchResult> {
    return this._unary((cb) => this._client.batchActions(req, cb))
  }

  interact(req: InteractRequest): Promise<InteractResult> {
    return this._unary((cb) => this._client.interact(req, cb))
  }

  close(): void {
    this._client.close()
  }

  private _unary<T>(call: (cb: _CB<T>) => void): Promise<T> {
    return new Promise((resolve, reject) => {
      call((err, res) => {
        if (err) reject(err)
        else resolve(res)
      })
    })
  }
}
