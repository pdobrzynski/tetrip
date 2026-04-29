import { GrpcClient } from '../transport/GrpcClient'
import { TreeCache } from '../state/TreeCache'
import { LocatorQuery } from '../Locator'
import { AccessibilityNode } from '../state/StateDetector'
import { UIEvent } from './EventStream'

export type AnrType = 'anr' | 'crash'

/**
 * Handle for an Android ANR ("isn't responding") or crash ("has stopped") dialog.
 * Returned via `device.on('anr', ...)`.
 *
 * @example
 * // Auto-dismiss system app ANRs, let test app crashes surface normally.
 * device.on('anr', (dialog) => {
 *   if (dialog.appLabel !== 'MyTestApp') dialog.wait()
 * })
 */
export class AnrDialog {
  /** App label parsed from the dialog title, e.g. "Quickstep" or "TestApp". */
  readonly appLabel: string
  /** 'anr' when "isn't responding" (Wait is available), 'crash' when "has stopped". */
  readonly type: AnrType

  constructor(
    private readonly grpc: GrpcClient,
    private readonly treeCache: TreeCache,
    appLabel: string,
    type: AnrType
  ) {
    this.appLabel = appLabel
    this.type = type
  }

  /** Clicks "Wait" — keeps the app alive. Only present on ANR dialogs, not crashes. */
  async wait(): Promise<void> {
    await this.tapFirst([{ resourceId: 'aerr_wait' }, { text: 'Wait' }])
  }

  /** Clicks "Close app" / "Force close". */
  async close(): Promise<void> {
    await this.tapFirst([
      { resourceId: 'aerr_close' },
      { text: 'Close app' },
      { text: 'Force close' },
      { text: 'OK' },
    ])
  }

  private async tapFirst(queries: LocatorQuery[]): Promise<void> {
    await this.treeCache.get()
    for (const query of queries) {
      const node = this.treeCache.query(query)[0]
      if (node) {
        await this.tap(node)
        return
      }
    }
    throw new Error(
      `AnrDialog: no button found. Tried: ${queries.map((q) => JSON.stringify(q)).join(', ')}`
    )
  }

  private async tap(node: AccessibilityNode): Promise<void> {
    const x = (node.bounds.left + node.bounds.right) / 2
    const y = (node.bounds.top + node.bounds.bottom) / 2
    await this.grpc.tap({ x, y })
  }
}

// ── Detection ─────────────────────────────────────────────────────────────────

// Resource IDs present in Android's ANR/crash error dialogs across API levels.
const ANR_RESOURCE_IDS = ['aerr_wait', 'aerr_close', 'aerr_report', 'aerr_restart']

/** True when any node in the tree carries an ANR/crash error-dialog resource ID. */
export function isAnrDialogPresent(tree: { nodes: AccessibilityNode[] }): boolean {
  return tree.nodes.some((n) => ANR_RESOURCE_IDS.some((id) => n.resource_id.includes(id)))
}

// Text fragments that appear in the title of ANR/crash dialogs (English only).
const ANR_TITLE_PATTERNS = ["isn't responding", "keeps stopping", "has stopped"]

/**
 * Returns an `AnrDialog` if the event indicates an ANR or crash dialog appeared,
 * or `null` otherwise.
 *
 * Detection uses two signals:
 *  1. Diff-based: ADDED nodes contain Android error dialog resource IDs —
 *     locale-independent and works across API levels.
 *  2. Text fallback: ADDED node text matches known ANR/crash title patterns —
 *     catches cases where resource IDs differ from the standard set (custom ROMs,
 *     API level variations).
 */
export function detectAnrDialog(event: UIEvent, grpc: GrpcClient, treeCache: TreeCache): AnrDialog | null {
  if (event.type !== 'NODE_APPEARED' && event.type !== 'NAVIGATION') return null

  const added = event.diffs.filter((d) => d.kind === 'ADDED')
  if (added.length === 0) return null

  const hasAnrButtons = added.some((d) =>
    ANR_RESOURCE_IDS.some((id) => (d.node?.resource_id ?? d.key).includes(id))
  )

  const titleDiff = added
    .filter((d) => d.node?.text)
    .find((d) => ANR_TITLE_PATTERNS.some((p) => d.node.text.toLowerCase().includes(p)))

  if (!hasAnrButtons && !titleDiff) return null

  const titleText = titleDiff?.node?.text ?? ''
  const appLabel = parseAppLabel(titleText)
  const type: AnrType = titleText.toLowerCase().includes("isn't responding") ? 'anr' : 'crash'

  return new AnrDialog(grpc, treeCache, appLabel, type)
}

function parseAppLabel(title: string): string {
  for (const pattern of ANR_TITLE_PATTERNS) {
    const idx = title.toLowerCase().indexOf(pattern)
    if (idx > 0) return title.slice(0, idx).trim()
  }
  return title
}
