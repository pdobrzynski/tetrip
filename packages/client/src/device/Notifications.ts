import type { AccessibilityNode } from '../state/StateDetector.js'
import { ExtraValue, extraArgs } from '../platform/launch.js'
import {
  FLAG_INCLUDE_STOPPED_PACKAGES,
  NotificationInfo,
  parseBroadcastResult,
  parseNotifications,
} from '../platform/notifications.js'
import { userError } from '../utils/userError.js'
import type { DeviceContext } from './context.js'
import type { Apps } from './Apps.js'

/** How often the logcat token lookup re-checks - and the notification waits, on a device without a notification listener. */
export const NOTIFICATION_POLL_MS = 250

/** How long the daemon's notification listener may take to connect before the notification waits fall back to polling. */
const NOTIFICATION_LISTENER_MS = 2_000

/** Package of the status bar and the notification shade. */
const SYSTEM_UI = 'com.android.systemui'

export type NotificationMatch = string | RegExp | ((n: NotificationInfo) => boolean)

/** Broadcasts, the notification shade, and the notifications apps post. */
export class Notifications {
  constructor(
    private readonly ctx: DeviceContext,
    private readonly apps: Apps
  ) {}

  async broadcast(
    stack: string,
    packageId: string,
    action: string,
    extras: Record<string, ExtraValue>
  ): Promise<{ code: number; data: string | null }> {
    const startedAt = Date.now()
    const out = await this.ctx.tunnel.shell(
      'am',
      'broadcast',
      '-f',
      String(FLAG_INCLUDE_STOPPED_PACKAGES),
      '-p',
      packageId,
      '-a',
      action,
      ...extraArgs(extras)
    )
    const result = parseBroadcastResult(out)
    if (!result) throw userError(`broadcast(${action}) failed: ${out.trim()}`, stack)
    this.ctx.emitSystem(
      'broadcast',
      `${action} → ${result.code}${result.data !== null ? ` "${result.data}"` : ''}`,
      startedAt
    )
    return result
  }

  async open(stack: string, timeout: number): Promise<void> {
    const startedAt = Date.now()
    await this.ctx.restore.register({ key: 'notification shade', undo: [{ shell: ['cmd', 'statusbar', 'collapse'] }] })
    await this.ctx.tunnel.shell('cmd', 'statusbar', 'expand-notifications')
    this.ctx.treeCache.invalidate()
    await this.ctx.waiter.waitUntil(
      (tree) => hasSystemUi(tree.nodes),
      timeout,
      'openNotifications() - waiting for the notification shade to open',
      stack
    )
    this.ctx.emitSystem('openNotifications', undefined, startedAt)
  }

  async close(stack: string, timeout: number): Promise<void> {
    const startedAt = Date.now()
    await this.ctx.tunnel.shell('cmd', 'statusbar', 'collapse')
    this.ctx.treeCache.invalidate()
    await this.ctx.waiter.waitUntil(
      (tree) => !hasSystemUi(tree.nodes),
      timeout,
      'closeNotifications() - waiting for the notification shade to close',
      stack
    )
    await this.ctx.restore.forget('notification shade')
    this.ctx.emitSystem('closeNotifications', undefined, startedAt)
  }

  async list(packageId?: string): Promise<NotificationInfo[]> {
    const all = parseNotifications(await this.ctx.tunnel.shell('dumpsys', 'notification', '--noredact'))
    return packageId ? all.filter((n) => n.packageName === packageId) : all
  }

  async waitFor(
    stack: string,
    packageId: string,
    match: NotificationMatch,
    timeout: number
  ): Promise<NotificationInfo> {
    const test =
      typeof match === 'function'
        ? match
        : (n: NotificationInfo) => (typeof match === 'string' ? n.title === match : match.test(n.title ?? ''))
    const until = Date.now() + timeout
    let seen = await this.changes(-1, NOTIFICATION_LISTENER_MS)
    for (;;) {
      const posted = await this.list(packageId)
      const found = posted.find(test)
      if (found) return found
      if (Date.now() >= until) {
        const list = posted.length
          ? posted.map((n) => `    "${n.title ?? ''}"  ${n.text ?? ''}  (channel ${n.channel})`).join('\n')
          : '    none'
        const what = typeof match === 'function' ? 'the predicate' : String(match)
        throw userError(
          `Timed out after ${timeout}ms waiting for a notification from ${packageId} matching ${what}\n  Posted now:\n${list}`,
          stack
        )
      }
      seen = await this.nextChange(seen, until)
    }
  }

  async clear(stack: string, packageId: string, timeout: number): Promise<void> {
    const startedAt = Date.now()
    this.apps.relaunching(packageId)
    const until = Date.now() + timeout
    let seen = await this.changes(-1, NOTIFICATION_LISTENER_MS)
    await this.apps.forceStop(packageId)
    while ((await this.list(packageId)).length > 0) {
      if (Date.now() >= until) {
        throw userError(`clearNotifications(${packageId}): notifications were still posted after ${timeout}ms`, stack)
      }
      seen = await this.nextChange(seen, until)
    }
    this.ctx.emitSystem('clearNotifications', packageId, startedAt)
  }

  /**
   * How often notifications changed so far, once the count exceeds `after` (-1:
   * at once), as the daemon's notification listener reports them; null when the
   * listener is unavailable or `timeout` passed.
   */
  private async changes(after: number, timeout: number): Promise<number | null> {
    const res = await this.ctx.grpc.awaitNotificationChange({ after, timeout_ms: Math.max(0, timeout) })
    return res.available ? res.changes : null
  }

  /**
   * Waits for the next notification change after `seen` (at most until `until`)
   * and returns the new count. Without a listener (`seen` null) - some vendor
   * builds refuse it - it re-checks after NOTIFICATION_POLL_MS instead.
   */
  private async nextChange(seen: number | null, until: number): Promise<number | null> {
    if (seen === null) {
      await new Promise((r) => setTimeout(r, NOTIFICATION_POLL_MS))
      return null
    }
    return (await this.changes(seen, until - Date.now())) ?? seen
  }
}

/** True when a node of the notification shade (System UI) is in the tree. */
function hasSystemUi(nodes: AccessibilityNode[]): boolean {
  return nodes.some((n) => n.package_name === SYSTEM_UI || hasSystemUi(n.children))
}
