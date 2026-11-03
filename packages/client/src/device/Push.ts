import { FCM_SERVICE_ACCOUNT_ENV } from '../platform/Capabilities.js'
import { FCM_TOKEN_PATTERN, FcmSender, PushMessage, loadServiceAccount, tokenFromBody } from '../push/Fcm.js'
import { userError } from '../utils/userError.js'
import { DeviceContext, requireFeature } from './context.js'
import type { ApiMocking } from './ApiMocking.js'
import { NOTIFICATION_POLL_MS } from './Notifications.js'

/** Default wait for push delivery and FCM token registration - from under a second to tens of seconds. */
export const PUSH_TIMEOUT_MS = 30_000

/** Real push messages through Firebase Cloud Messaging. */
export class Push {
  /** FCM sender for send(); created on first use. */
  private fcm: FcmSender | null = null

  constructor(
    private readonly ctx: DeviceContext,
    private readonly api: ApiMocking
  ) {}

  async send(stack: string, message: PushMessage): Promise<string> {
    requireFeature(this.ctx, 'push.fcm', 'sendPush()', 'Google Play services and a Firebase service account key', stack)
    const startedAt = Date.now()
    let name: string
    try {
      this.fcm ??= new FcmSender(loadServiceAccount(process.env[FCM_SERVICE_ACCOUNT_ENV]!))
      name = await this.fcm.send(message)
    } catch (err) {
      throw userError(`sendPush(): ${(err as Error).message}`, stack)
    }
    const kind = message.title !== undefined || message.body !== undefined ? 'notification' : 'data'
    this.ctx.emitSystem('sendPush', `${kind}: ${message.title ?? JSON.stringify(message.data ?? {})}`, startedAt)
    return name
  }

  async waitForToken(
    stack: string,
    { request, logcat, timeout }: { request: string; logcat?: { packageId: string; tag: string }; timeout: number }
  ): Promise<string> {
    const startedAt = Date.now()
    let token: string | null
    if (logcat) {
      token = await this.tokenFromLogcat(logcat.packageId, logcat.tag, timeout, stack)
    } else {
      const req = await this.api.waitForRequest(stack, request, { timeout })
      token = tokenFromBody(req.body)
      if (!token) {
        throw userError(
          `waitForFcmToken(): ${request} arrived but its body has no FCM token: ${req.body.slice(0, 200)}`,
          stack
        )
      }
    }
    this.ctx.emitSystem('waitForFcmToken', `${token.slice(0, 12)}…`, startedAt)
    return token
  }

  private async tokenFromLogcat(packageId: string, tag: string, timeout: number, stack: string): Promise<string> {
    const { tunnel } = this.ctx
    const until = Date.now() + timeout
    for (;;) {
      const pid = (await tunnel.shell('pidof', packageId)).trim().split(/\s+/)[0]
      if (pid) {
        const log = await tunnel.shell('logcat', '-d', '-v', 'raw', `--pid=${pid}`, '-s', `${tag}:*`)
        const tokens = log.match(new RegExp(FCM_TOKEN_PATTERN.source, 'g'))
        if (tokens?.length) return tokens[tokens.length - 1]!
      }
      if (Date.now() >= until) {
        throw userError(
          `waitForFcmToken(): no FCM token in ${packageId}'s log (tag ${tag}) after ${timeout}ms` +
            (pid ? '' : ` - ${packageId} is not running`),
          stack
        )
      }
      await new Promise((r) => setTimeout(r, NOTIFICATION_POLL_MS))
    }
  }
}
