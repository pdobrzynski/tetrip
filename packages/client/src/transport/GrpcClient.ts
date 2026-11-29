import * as grpc from '@grpc/grpc-js'
import { DeviceServiceClient as _GeneratedClient } from '../generated/device.js'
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
  DiagnosticsRequest,
  DiagnosticEvent,
  HelloRequest,
  HelloResponse,
  KeyboardState,
  KeyboardMode,
  StreamRequest,
  ConfigurationQuery,
  NotificationChangeQuery,
  NotificationChangeResult,
} from '../generated/device.js'
import type { AccessibilityTree } from '../state/StateDetector.js'
import { TOKEN_HEADER } from './token.js'

export type {
  ActionResult,
  DragAction,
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
} from '../generated/device.js'

type _Client = InstanceType<typeof _GeneratedClient>
type _CB<T> = (err: grpc.ServiceError | null, res: T) => void
type _Invoker<T> = (meta: grpc.Metadata, opts: grpc.CallOptions, cb: _CB<T>) => void

// Default per-RPC deadline. Long enough to cover slow screenshots on emulators
// and `interact` calls that wait for an element to appear, short enough that a
// dead daemon surfaces as DEADLINE_EXCEEDED instead of hanging the test run.
const DEFAULT_DEADLINE_MS = 30_000

// `interact` and `batchActions` carry their own server-side timeouts; we add a
// buffer so the gRPC deadline never fires before the daemon can respond with
// its own timeout error.
const DEADLINE_BUFFER_MS = 5_000

export class GrpcClient {
  private readonly _client: _Client

  /** Called with the `tree_version` of every action result (0 when the daemon could not settle it). */
  onTreeVersion: ((version: number) => void) | null = null

  /** @param token Session token the daemon was started with (see transport/token.ts). */
  constructor(
    address: string,
    private readonly token?: string
  ) {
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

  hello(req: HelloRequest): Promise<HelloResponse> {
    return this._unary((m, o, cb) => this._client.hello(req, m, o, cb))
  }

  tap(req: TapRequest): Promise<ActionResult> {
    return this._unary((m, o, cb) => this._client.tap(req, m, o, cb))
  }

  type(req: TypeRequest): Promise<ActionResult> {
    return this._unary((m, o, cb) => this._client.type(req, m, o, cb))
  }

  typeIntoNth(req: TypeIntoNthRequest): Promise<ActionResult> {
    return this._unary((m, o, cb) => this._client.typeIntoNth(req, m, o, cb))
  }

  longPress(req: TapRequest): Promise<ActionResult> {
    return this._unary((m, o, cb) => this._client.longPress(req, m, o, cb))
  }

  goBack(): Promise<ActionResult> {
    return this._unary((m, o, cb) => this._client.goBack({}, m, o, cb))
  }

  getKeyboard(): Promise<KeyboardState> {
    return this._unary((m, o, cb) => this._client.getKeyboard({}, m, o, cb))
  }

  /** Keeps the soft keyboard hidden (or lets it show) while this client holds the event stream. */
  setKeyboard(req: KeyboardMode): Promise<KeyboardState> {
    return this._unary((m, o, cb) => this._client.setKeyboard(req, m, o, cb))
  }

  /** Resolves once the device configuration matches `req` - the daemon waits up to `req.timeout_ms`. */
  awaitConfiguration(req: ConfigurationQuery): Promise<ActionResult> {
    return this._unary(
      (m, o, cb) => this._client.awaitConfiguration(req, m, o, cb),
      req.timeout_ms + DEFAULT_DEADLINE_MS
    )
  }

  /** Resolves once notifications changed more often than `req.after` - the daemon waits up to `req.timeout_ms`. */
  awaitNotificationChange(req: NotificationChangeQuery): Promise<NotificationChangeResult> {
    return this._unary(
      (m, o, cb) => this._client.awaitNotificationChange(req, m, o, cb),
      req.timeout_ms + DEFAULT_DEADLINE_MS
    )
  }

  hideKeyboard(): Promise<ActionResult> {
    return this._unary((m, o, cb) => this._client.hideKeyboard({}, m, o, cb))
  }

  swipe(req: SwipeRequest): Promise<ActionResult> {
    return this._unary((m, o, cb) => this._client.swipe(req, m, o, cb))
  }

  screenshot(deadlineMs = DEFAULT_DEADLINE_MS): Promise<ScreenshotResult> {
    return this._unary((m, o, cb) => this._client.screenshot({}, m, o, cb), deadlineMs)
  }

  getTree(): Promise<AccessibilityTree> {
    return this._unary<GeneratedTree>((m, o, cb) => this._client.getTree({}, m, o, cb)).then(
      (t) => t as unknown as AccessibilityTree
    )
  }

  /** Opens the event stream; the daemon serves one at a time. Its keyboard mode lasts while it is open. */
  streamEvents(req: StreamRequest = { keep_keyboard_hidden: false }): grpc.ClientReadableStream<UIEvent> {
    return this._client.streamEvents(req, this._metadata())
  }

  streamDiagnostics(req: DiagnosticsRequest): grpc.ClientReadableStream<DiagnosticEvent> {
    return this._client.streamDiagnostics(req, this._metadata())
  }

  scroll(req: ScrollRequest): Promise<ActionResult> {
    return this._unary((m, o, cb) => this._client.scroll(req, m, o, cb))
  }

  pressKey(req: PressKeyRequest): Promise<ActionResult> {
    return this._unary((m, o, cb) => this._client.pressKey(req, m, o, cb))
  }

  clearText(req: ClearTextRequest): Promise<ActionResult> {
    return this._unary((m, o, cb) => this._client.clearText(req, m, o, cb))
  }

  batchActions(req: BatchRequest): Promise<BatchResult> {
    const waitBudget = req.actions.reduce(
      (acc, a) => acc + (a.wait?.timeout_ms ?? 0) + (a.interact?.wait?.timeout_ms ?? 0),
      0
    )
    return this._unary((m, o, cb) => this._client.batchActions(req, m, o, cb), waitBudget + DEFAULT_DEADLINE_MS)
  }

  interact(req: InteractRequest): Promise<InteractResult> {
    const waitMs = req.wait?.timeout_ms ?? 0
    return this._unary(
      (m, o, cb) => this._client.interact(req, m, o, cb),
      waitMs > 0 ? waitMs + DEADLINE_BUFFER_MS : DEFAULT_DEADLINE_MS
    )
  }

  close(): void {
    this._client.close()
  }

  private _metadata(): grpc.Metadata {
    const meta = new grpc.Metadata()
    if (this.token) meta.set(TOKEN_HEADER, this.token)
    return meta
  }

  private _unary<T>(call: _Invoker<T>, deadlineMs: number = DEFAULT_DEADLINE_MS): Promise<T> {
    const meta = this._metadata()
    const options: grpc.CallOptions = { deadline: Date.now() + deadlineMs }
    return new Promise((resolve, reject) => {
      call(meta, options, (err, res) => {
        if (err) return reject(err)
        const version = (res as { tree_version?: number }).tree_version
        if (version !== undefined) this.onTreeVersion?.(version)
        resolve(res)
      })
    })
  }
}
