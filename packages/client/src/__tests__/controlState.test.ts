import { readFileSync } from 'fs'
import { join } from 'path'
import { describe, it, expect, vi } from 'vitest'
import { Locator } from '../Locator.js'
import type { LocatorQuery } from '../Locator.js'
import { expect as tetripExpect } from '../expect.js'
import type { AccessibilityNode, AccessibilityTree } from '../state/StateDetector.js'
import { TreeCache } from '../state/TreeCache.js'
import type { Waiter } from '../state/Waiter.js'
import type { GrpcClient } from '../transport/GrpcClient.js'

/**
 * Trees captured on a Galaxy S23 (Android 16), trimmed to each label's
 * ancestors and its control: Compose apps (Jetchat, Reply, Now in Android,
 * Sunflower) and view-based ones (MD3 Showcase dialogs, Samsung Settings).
 * Empty and false fields are left out.
 */
const TREES = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'control-trees.json'), 'utf-8')) as Record<
  string,
  Partial<AccessibilityNode>[]
>

function fill(n: Partial<AccessibilityNode>): AccessibilityNode {
  return {
    resource_id: '',
    class_name: '',
    text: '',
    content_desc: '',
    clickable: false,
    focused: false,
    checked: false,
    editable: false,
    scrollable: false,
    visible: false,
    enabled: false,
    selected: false,
    checkable: false,
    screen_reader_focusable: false,
    bounds: { left: 0, top: 0, right: 0, bottom: 0 },
    node_key: '',
    content_hash: 0,
    ...n,
  }
}

/** A locator over the captured tree `name`; its waits check once, then time out the way Waiter's do. */
async function on(name: string, query: LocatorQuery): Promise<Locator> {
  const tree: AccessibilityTree = { nodes: TREES[name]!.map(fill) }
  const grpc = {
    getTree: () => Promise.resolve(tree),
    interact: vi.fn().mockResolvedValue({ success: true, error: '', started_at: 0, finished_at: 0 }),
  }
  const cache = new TreeCache(grpc as unknown as GrpcClient)
  await cache.get()
  const waiter = {
    waitUntil: vi.fn((predicate: (t: AccessibilityTree) => boolean, timeout: number, label: string) =>
      predicate(tree) ? Promise.resolve() : Promise.reject(new Error(`Timed out after ${timeout}ms\n\n  ${label}`))
    ),
    nextChange: vi.fn((ms: number) => new Promise((r) => setTimeout(r, ms))),
  } as unknown as Waiter
  lastInteract = grpc.interact
  return new Locator(query, waiter, cache, grpc as unknown as GrpcClient)
}

let lastInteract: ReturnType<typeof vi.fn> | undefined

/** The bounds of the node carrying `contentDesc` in the captured tree `name` - a locator the client resolves. */
function boundsOf(name: string, contentDesc: string) {
  return TREES[name]!.find((n) => n.content_desc === contentDesc)!.bounds!
}

const failure = (p: Promise<void>) =>
  p.then(
    () => '(passed)',
    (e: Error) => e.message
  )

describe('state assertions read the control the element belongs to', () => {
  it("Compose: an icon button's state is on the parent, not on the icon with the description", async () => {
    const empty = await on('jetchat-empty', { contentDesc: 'Send' })
    await tetripExpect(empty).toBeDisabled()
    expect(await empty.isEnabled()).toBe(false)
    const typed = await on('jetchat-typed', { contentDesc: 'Send' })
    await tetripExpect(typed).toBeEnabled()
    expect(await typed.isEnabled()).toBe(true)
  })

  it('Compose: a card that turns checked on long-press, located by its subject', async () => {
    await tetripExpect(await on('reply-inbox', { text: 'Bonjour from Paris' })).toBeChecked({ checked: false })
    const selected = await on('reply-selected', { text: 'Bonjour from Paris' })
    await tetripExpect(selected).toBeChecked()
    expect(await selected.isChecked()).toBe(true)
  })

  it('Compose: radio options located by their label', async () => {
    await tetripExpect(await on('nia-settings', { text: 'System default' })).toBeChecked()
    await tetripExpect(await on('nia-settings', { text: 'Dark' })).not.toBeChecked()
  })

  it('Compose: the selected navigation item, which is not clickable', async () => {
    await tetripExpect(await on('nia-foryou', { text: 'For you' })).toBeSelected()
    await tetripExpect(await on('nia-foryou', { text: 'Interests' })).toBeSelected({ selected: false })
  })

  it('Compose: a selected tab', async () => {
    await tetripExpect(await on('sunflower-home', { text: 'My garden' })).toBeSelected()
    await tetripExpect(await on('sunflower-home', { text: 'Plant list' })).not.toBeSelected()
  })

  it('views: a label that is the control itself', async () => {
    await tetripExpect(await on('md3-multi-choice', { text: 'Wifi' })).toBeChecked()
    await tetripExpect(await on('md3-multi-choice', { text: 'Bluetooth' })).toBeChecked({ checked: false })
  })
})

describe('toBeChecked on something not checkable', () => {
  it('fails in every form, instead of reading "not checked"', async () => {
    // The Wi-Fi title of a settings row; the row is clickable, the switch a separate node.
    const title = await on('settings-connections', { text: 'Wi-Fi' })
    for (const assertion of [
      tetripExpect(title).toBeChecked(),
      tetripExpect(title).toBeChecked({ checked: false }),
      tetripExpect(title).not.toBeChecked(),
    ]) {
      expect(await failure(assertion)).toContain(
        'It is not checkable, nor inside a control a screen reader treats as one'
      )
    }
  })
})

describe('failure messages', () => {
  it('name the control the state was read from', async () => {
    const message = await failure(tetripExpect(await on('jetchat-empty', { contentDesc: 'Send' })).toBeEnabled())
    expect(message).toContain('Received: text "", content description "Send" (visible, enabled)')
    expect(message).toContain('State read from the control it belongs to: View at (878,2012)-(1013,2147) (disabled)')
  })

  it('say when that control is not checkable', async () => {
    const message = await failure(tetripExpect(await on('nia-foryou', { text: 'For you' })).toBeChecked())
    expect(message).toMatch(
      /State read from the control it belongs to: View at .* \(enabled, not checkable, selected\)/
    )
  })
})

describe('actions wait for the control to be enabled', () => {
  it("does not tap a disabled button's icon, and says why", async () => {
    const icon = await on('jetchat-empty', { bounds: boundsOf('jetchat-empty', 'Send') })
    const message = await failure(icon.tap({ timeout: 300 }))
    expect(message).toContain('✗ enabled')
    expect(message).toContain('State read from the control it belongs to: View at (878,2012)-(1013,2147) (disabled)')
    expect(lastInteract).not.toHaveBeenCalled()
  })

  it('taps it once the button is enabled', async () => {
    const icon = await on('jetchat-typed', { bounds: boundsOf('jetchat-typed', 'Send') })
    await icon.tap({ timeout: 300 })
    expect(lastInteract).toHaveBeenCalledTimes(1)
  })
})
