import { GrpcClient } from '../transport/GrpcClient.js'
import { TreeCache } from '../state/TreeCache.js'
import { LocatorQuery } from '../Locator.js'
import { AccessibilityNode } from '../state/StateDetector.js'
import { UIEvent } from './EventStream.js'
import { callerStack, userError } from '../utils/userError.js'

/**
 * Friendly names for Android permission groups.
 * Covers all groups that show a runtime dialog on modern Android.
 * Use `'unknown'` when the dialog text doesn't match any known group
 * (e.g. on non-English devices or custom OEM dialogs).
 */
export type AndroidPermission =
  | 'camera'
  | 'microphone'
  | 'location'
  | 'contacts'
  | 'phone'
  | 'sms'
  | 'storage'
  | 'calendar'
  | 'sensors'
  | 'activity'
  | 'bluetooth'
  | 'notifications'
  | 'nearby-devices'
  | 'unknown'

const PERMISSION_KEYWORDS: Record<Exclude<AndroidPermission, 'unknown'>, readonly string[]> = {
  camera: ['camera', 'take pictures', 'take photos', 'record video', 'photos and videos'],
  microphone: ['microphone', 'record audio'],
  location: ['location'],
  contacts: ['contacts'],
  phone: ['phone', 'call logs', 'calls'],
  sms: ['sms', 'text messages', 'mms'],
  storage: ['storage', 'files', 'access photos', 'access media', 'access music'],
  calendar: ['calendar', 'events'],
  sensors: ['body sensors'],
  activity: ['physical activity', 'activity recognition'],
  bluetooth: ['bluetooth'],
  notifications: ['send you notifications', 'notifications'],
  'nearby-devices': ['nearby devices', 'find, connect to, and determine'],
}

/**
 * Handle for an Android permission dialog.
 * Returned via `device.on('permission', ...)` or `device.waitForPermission()`.
 *
 * Taps by resource ID first (stable across locales), falls back to text.
 * Supports all allow variants Android offers depending on API level and
 * permission type: background, foreground-only, and one-shot.
 *
 * @example
 * device.on('permission', dialog => dialog.allow())
 *
 * const [dialog] = await Promise.all([
 *   device.waitForPermission('location'),
 *   device.getById('btn_get_directions').tap(),
 * ])
 * await dialog.allowWhileUsing()
 * await dialog.allowOnce()   // "Only this time"
 */
export class PermissionDialog {
  readonly permission: AndroidPermission

  constructor(
    private readonly grpc: GrpcClient,
    private readonly treeCache: TreeCache,
    permission: AndroidPermission
  ) {
    this.permission = permission
  }

  /**
   * Taps the most permissive allow button available.
   * Tries background ("Allow all the time") first, then foreground-only
   * ("While using the app"), then the generic "Allow" fallback.
   */
  async allow(): Promise<void> {
    const stack = callerStack()
    await this.tapFirst(
      [
        { resourceId: 'permission_allow_button' },
        { text: 'Allow all the time' },
        { text: 'Allow' },
        { resourceId: 'permission_allow_foreground_only_button' },
        { text: 'While using the app' },
        { text: 'Allow only while using the app' },
        { text: 'Only while using the app' },
      ],
      { stack }
    )
  }

  /**
   * Taps "Allow only while using the app" / "While using the app".
   * Falls back to `allow()` if the button isn't present (single-option dialogs).
   */
  async allowWhileUsing(): Promise<void> {
    const stack = callerStack()
    const hit = await this.tapFirst(
      [
        { resourceId: 'permission_allow_foreground_only_button' },
        { text: 'While using the app' },
        { text: 'Allow only while using the app' },
        { text: 'Only while using the app' },
      ],
      { throws: false, stack }
    )
    if (!hit)
      await this.tapFirst(
        [{ resourceId: 'permission_allow_button' }, { text: 'Allow all the time' }, { text: 'Allow' }],
        { stack }
      )
  }

  /**
   * Taps "Only this time" (one-shot grant).
   * Falls back to `allowWhileUsing()` if the button isn't present.
   */
  async allowOnce(): Promise<void> {
    const stack = callerStack()
    const hit = await this.tapFirst([{ resourceId: 'permission_allow_one_time_button' }, { text: 'Only this time' }], {
      throws: false,
      stack,
    })
    if (!hit) {
      const hit2 = await this.tapFirst(
        [
          { resourceId: 'permission_allow_foreground_only_button' },
          { text: 'While using the app' },
          { text: 'Allow only while using the app' },
          { text: 'Only while using the app' },
        ],
        { throws: false, stack }
      )
      if (!hit2)
        await this.tapFirst(
          [{ resourceId: 'permission_allow_button' }, { text: 'Allow all the time' }, { text: 'Allow' }],
          { stack }
        )
    }
  }

  /** Taps "Don't allow" / "Deny". */
  async deny(): Promise<void> {
    const stack = callerStack()
    await this.tapFirst([{ resourceId: 'permission_deny_button' }, { text: "Don't allow" }, { text: 'Deny' }], {
      stack,
    })
  }

  private async tapFirst(
    queries: LocatorQuery[],
    { throws = true, stack }: { throws?: boolean; stack: string }
  ): Promise<boolean> {
    await this.treeCache.get()
    for (const query of queries) {
      const node = this.treeCache.query(query)[0]
      if (node) {
        if (await this.tap(node)) return true
        if (throws) throw userError(`PermissionDialog: tapping ${JSON.stringify(query)} was not delivered`, stack)
        return false
      }
    }
    if (throws) {
      throw userError(
        `PermissionDialog: no matching button found.\nTried: ${queries.map((q) => JSON.stringify(q)).join(', ')}`,
        stack
      )
    }
    return false
  }

  /**
   * Taps `node`, and again if the same button is still there a moment later: a
   * dialog drops taps while its window animates in (Samsung slides it up from
   * the bottom), and the tree cannot show that animation. A changed dialog - a
   * follow-up question - is never tapped again.
   */
  private async tap(node: AccessibilityNode): Promise<boolean> {
    const x = (node.bounds.left + node.bounds.right) / 2
    const y = (node.bounds.top + node.bounds.bottom) / 2
    for (let attempt = 1; ; attempt++) {
      if (!(await this.grpc.tap({ x, y })).success) return false
      if (attempt === TAP_ATTEMPTS || !(await this.stillShows(node))) return true
    }
  }

  /** True when `node` - same button, text and place - is still on screen after TAP_CHECK_MS. */
  private async stillShows(node: AccessibilityNode): Promise<boolean> {
    const until = Date.now() + TAP_CHECK_MS
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, TAP_CHECK_POLL_MS))
      this.treeCache.invalidate()
      await this.treeCache.get()
      const same = this.treeCache
        .query({ resourceId: node.resource_id, text: node.text })
        .some((n) => JSON.stringify(n.bounds) === JSON.stringify(node.bounds))
      if (!same) return false
    }
    return true
  }
}

/** A dialog button is tapped at most this often when its taps are dropped. */
const TAP_ATTEMPTS = 3
/** How long, and how often, a tapped button is checked for having taken effect. */
const TAP_CHECK_MS = 1_000
const TAP_CHECK_POLL_MS = 100

const PERMISSION_CONTROLLER_PATTERNS = [
  'permission_allow_button',
  'permission_deny_button',
  'grant_dialog',
  'permissioncontroller',
  'packageinstaller',
]

/** True when any node in the tree carries a permission-controller resource ID. */
export function isPermissionDialogPresent(tree: { nodes: AccessibilityNode[] }): boolean {
  return tree.nodes.some((n) => PERMISSION_CONTROLLER_PATTERNS.some((p) => n.resource_id.includes(p)))
}

const PERMISSION_WINDOW_SUBSTRINGS = ['permissioncontroller', 'packageinstaller', 'grantpermissions']

/**
 * Returns a `PermissionDialog` if the event indicates a permission dialog just
 * appeared, or `null` otherwise.
 *
 * Three detection signals, tried in order of confidence:
 *  1. Window package: `event_package` contains the permission controller package
 *     name (locale-independent, fires on WINDOW_STATE_CHANGED).
 *  2. Destination class: `destination` contains a permission controller class name
 *     (locale-independent, populated on NAVIGATION events).
 *  3. Diff-based fallback: ADDED nodes contain permission controller resource IDs
 *     (locale-independent, catches cases where the window signal is absent).
 *
 * The event type is not consulted: a dialog's nodes often arrive in the same
 * diff batch as the removal of the screen beneath it, which the daemon types
 * NODE_DISAPPEARED.
 *
 * The permission group is inferred from dialog text keywords (English only -
 * falls back to `'unknown'` on other locales).
 */
export function detectPermissionDialog(
  event: UIEvent,
  grpc: GrpcClient,
  treeCache: TreeCache
): PermissionDialog | null {
  const added = event.diffs.filter((d) => d.kind === 'ADDED')

  const isPermissionWindow =
    (event.event_package != null &&
      PERMISSION_WINDOW_SUBSTRINGS.some((p) => event.event_package!.toLowerCase().includes(p))) ||
    (event.destination != null &&
      PERMISSION_WINDOW_SUBSTRINGS.some((p) => event.destination!.toLowerCase().includes(p)))

  if (!isPermissionWindow) {
    const isDialog = added.some((d) =>
      PERMISSION_CONTROLLER_PATTERNS.some((p) => (d.node?.resource_id ?? d.key).includes(p))
    )
    if (!isDialog) return null
  }

  const addedText = added
    .filter((d) => d.node?.text)
    .map((d) => d.node.text.toLowerCase())
    .join(' ')

  const permission = detectPermissionType(addedText)
  return new PermissionDialog(grpc, treeCache, permission)
}

function detectPermissionType(text: string): AndroidPermission {
  for (const [permission, keywords] of Object.entries(PERMISSION_KEYWORDS) as [
    Exclude<AndroidPermission, 'unknown'>,
    readonly string[],
  ][]) {
    if (keywords.some((kw) => text.includes(kw))) return permission
  }
  return 'unknown'
}
