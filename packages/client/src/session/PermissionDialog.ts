import { GrpcClient } from '../transport/GrpcClient'
import { TreeCache } from '../state/TreeCache'
import { LocatorQuery } from '../Locator'
import { AccessibilityNode } from '../state/StateDetector'
import { NodeDiff } from './EventStream'

// ── Permission type ───────────────────────────────────────────────────────────

/**
 * Friendly names for Android dangerous permission groups.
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

/**
 * Maps each permission group to keywords that appear in Android's permission
 * dialog message text. English only — on non-English devices, detection falls
 * back to `'unknown'` but the dialog handle still works normally.
 */
const PERMISSION_KEYWORDS: Record<Exclude<AndroidPermission, 'unknown'>, readonly string[]> = {
  // "take pictures and record video" — Pixel wording; "camera" — other OEMs
  camera:         ['camera', 'take pictures', 'take photos', 'record video', 'photos and videos'],
  // "record audio" / "microphone" depending on API level
  microphone:     ['microphone', 'record audio'],
  location:       ['location'],
  contacts:       ['contacts'],
  phone:          ['phone', 'call logs', 'calls'],
  sms:            ['sms', 'text messages', 'mms'],
  // "access files" / "access photos" / "storage" depending on API level
  storage:        ['storage', 'files', 'access photos', 'access media', 'access music'],
  calendar:       ['calendar', 'events'],
  sensors:        ['body sensors'],
  activity:       ['physical activity', 'activity recognition'],
  bluetooth:      ['bluetooth'],
  notifications:  ['send you notifications', 'notifications'],
  'nearby-devices': ['nearby devices', 'find, connect to, and determine'],
}

// ── PermissionDialog ──────────────────────────────────────────────────────────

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
  /** Which permission group this dialog is requesting. */
  readonly permission: AndroidPermission

  constructor(
    private readonly grpc: GrpcClient,
    private readonly treeCache: TreeCache,
    permission: AndroidPermission,
  ) {
    this.permission = permission
  }

  /**
   * Taps the most permissive allow button available.
   * Tries background ("Allow all the time") first, then foreground-only
   * ("While using the app"), then the generic "Allow" fallback.
   */
  async allow(): Promise<void> {
    await this.tapFirst([
      { resourceId: 'permission_allow_button' },
      { text: 'Allow all the time' },
      { text: 'Allow' },
      { resourceId: 'permission_allow_foreground_only_button' },
      { text: 'While using the app' },          // Pixel / Android 11+ (short form)
      { text: 'Allow only while using the app' },
      { text: 'Only while using the app' },
    ])
  }

  /**
   * Taps "Allow only while using the app" / "While using the app".
   * Falls back to `allow()` if the button isn't present (single-option dialogs).
   */
  async allowWhileUsing(): Promise<void> {
    const hit = await this.tapFirst([
      { resourceId: 'permission_allow_foreground_only_button' },
      { text: 'While using the app' },          // Pixel / Android 11+ (short form)
      { text: 'Allow only while using the app' },
      { text: 'Only while using the app' },
    ], { throws: false })
    if (!hit) await this.allow()
  }

  /**
   * Taps "Only this time" (one-shot grant).
   * Falls back to `allowWhileUsing()` if the button isn't present.
   */
  async allowOnce(): Promise<void> {
    const hit = await this.tapFirst([
      { resourceId: 'permission_allow_one_time_button' },
      { text: 'Only this time' },
    ], { throws: false })
    if (!hit) await this.allowWhileUsing()
  }

  /** Taps "Don't allow" / "Deny". */
  async deny(): Promise<void> {
    await this.tapFirst([
      { resourceId: 'permission_deny_button' },
      { text: "Don't allow" },
      { text: 'Deny' },
    ])
  }

  // ── Internal ──────────────────────────────────────────────────────────────

  private async tapFirst(
    queries: LocatorQuery[],
    { throws = true }: { throws?: boolean } = {},
  ): Promise<boolean> {
    await this.treeCache.get()
    for (const query of queries) {
      const node = this.treeCache.query(query)[0]
      if (node) {
        await this.tap(node)
        return true
      }
    }
    if (throws) {
      throw new Error(
        `PermissionDialog: no matching button found.\nTried: ${queries.map(q => JSON.stringify(q)).join(', ')}`
      )
    }
    return false
  }

  private async tap(node: AccessibilityNode): Promise<void> {
    const x = (node.bounds.left + node.bounds.right) / 2
    const y = (node.bounds.top + node.bounds.bottom) / 2
    await this.grpc.tap({ x, y })
  }
}

// ── Detection ─────────────────────────────────────────────────────────────────

const PERMISSION_CONTROLLER_PATTERNS = [
  'permission_allow_button',
  'permission_deny_button',
  'grant_dialog',
  'permissioncontroller',
  'packageinstaller',   // pre-Android 10
]

const PERMISSION_WINDOW_PACKAGES = [
  'permissioncontroller',
  'packageinstaller',
]

/**
 * Returns a `PermissionDialog` if the event indicates a permission dialog just
 * appeared, or `null` otherwise.
 *
 * Two detection paths, tried in order:
 *  1. Window-layer: `event_package` contains the permission controller package
 *     name (locale-independent, fires on WINDOW_STATE_CHANGED before diffs arrive).
 *  2. Diff-based fallback: ADDED nodes contain permission controller resource IDs
 *     (locale-independent, works when event_package is absent).
 *
 * The permission group is inferred from dialog text keywords (English only —
 * falls back to `'unknown'` on other locales).
 */
export function detectPermissionDialog(
  diffs: NodeDiff[],
  grpc: GrpcClient,
  treeCache: TreeCache,
  event?: { event_package?: string },
): PermissionDialog | null {
  const added = diffs.filter(d => d.kind === 'ADDED')

  const isPermissionWindow =
    event?.event_package != null &&
    PERMISSION_WINDOW_PACKAGES.some(p => event.event_package!.includes(p))

  if (!isPermissionWindow) {
    const isDialog = added.some(d =>
      PERMISSION_CONTROLLER_PATTERNS.some(p => (d.node?.resource_id ?? d.key).includes(p))
    )
    if (!isDialog) return null
  }

  const addedText = added
    .filter(d => d.node?.text)
    .map(d => d.node.text.toLowerCase())
    .join(' ')

  const permission = detectPermissionType(addedText)
  console.log('[permission] dialog detected —', permission, '| text:', addedText.slice(0, 120))
  return new PermissionDialog(grpc, treeCache, permission)
}

function detectPermissionType(text: string): AndroidPermission {
  for (const [permission, keywords] of Object.entries(PERMISSION_KEYWORDS) as
      [Exclude<AndroidPermission, 'unknown'>, readonly string[]][]) {
    if (keywords.some(kw => text.includes(kw))) return permission
  }
  return 'unknown'
}
