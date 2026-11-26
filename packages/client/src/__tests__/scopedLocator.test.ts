import { describe, it, expect, vi } from 'vitest'
import { Locator } from '../Locator.js'
import type { LocatorQuery } from '../Locator.js'
import type { AccessibilityNode, AccessibilityTree } from '../state/StateDetector.js'
import { TreeCache } from '../state/TreeCache.js'
import type { Waiter } from '../state/Waiter.js'
import type { GrpcClient } from '../transport/GrpcClient.js'

function node(overrides: Partial<AccessibilityNode> & { node_key: string }): AccessibilityNode {
  return {
    resource_id: '',
    class_name: '',
    text: '',
    content_desc: '',
    clickable: false,
    focused: false,
    bounds: { left: 0, top: 0, right: 100, bottom: 50 },
    children: [],
    visible: true,
    enabled: true,
    checked: false,
    editable: false,
    scrollable: false,
    content_hash: 0,
    ...overrides,
  }
}

const ok = { success: true, error: '', started_at: 0, finished_at: 0 }

/** Locators over one shared tree, the way Device hands them out. */
async function setup(nodes: AccessibilityNode[]) {
  const tree: AccessibilityTree = { nodes }
  const grpc = {
    getTree: () => Promise.resolve(tree),
    interact: vi.fn().mockResolvedValue(ok),
    tap: vi.fn().mockResolvedValue(ok),
  }
  const cache = new TreeCache(grpc as unknown as GrpcClient)
  await cache.get()
  const waiter = {
    waitUntil: vi.fn().mockResolvedValue(undefined),
    nextChange: vi.fn().mockResolvedValue(undefined),
    appFailureSince: vi.fn().mockReturnValue(undefined),
  } as unknown as Waiter
  const locator = (q: LocatorQuery) => new Locator(q, waiter, cache, grpc as unknown as GrpcClient)
  return { locator, grpc }
}

// Two cards, each with a title and a bookmark button; the same "Saved" label
// on the nav bar and as the screen title.
const cards = [
  node({ node_key: 'card:w1/0', resource_id: 'card', content_desc: 'Card' }),
  node({ node_key: 'android.widget.TextView:w1/0/0', class_name: 'android.widget.TextView', text: 'Item 1' }),
  node({
    node_key: 'btn_bookmark:w1/0/1',
    resource_id: 'btn_bookmark',
    bounds: { left: 10, top: 10, right: 30, bottom: 30 },
  }),
  node({ node_key: 'card:w1/1', resource_id: 'card', content_desc: 'Card' }),
  node({ node_key: 'android.widget.TextView:w1/1/0', class_name: 'android.widget.TextView', text: 'Item 2' }),
  node({
    node_key: 'btn_bookmark:w1/1/1',
    resource_id: 'btn_bookmark',
    bounds: { left: 10, top: 110, right: 30, bottom: 130 },
  }),
  node({ node_key: 'nav_bar:w1/2', resource_id: 'nav_bar' }),
  node({ node_key: 'android.widget.TextView:w1/2/0', class_name: 'android.widget.TextView', text: 'Saved' }),
  node({ node_key: 'android.widget.TextView:w1/3', class_name: 'android.widget.TextView', text: 'Saved' }),
]

describe('scoped locators', () => {
  it('locator.getById() only matches inside the parent', async () => {
    const { locator } = await setup(cards)
    const second = locator({ resourceId: 'card' }).nth(1)
    expect(await second.getById('btn_bookmark').count()).toBe(1)
    expect(await second.getById('btn_bookmark').getAttribute('bounds')).toMatchObject({ top: 110 })
  })

  it('without .nth(), children of every parent match', async () => {
    const { locator } = await setup(cards)
    expect(await locator({ resourceId: 'card' }).getById('btn_bookmark').count()).toBe(2)
  })

  it('filter({ has }) keeps only elements containing a match', async () => {
    const { locator } = await setup(cards)
    const card = locator({ contentDesc: 'Card' }).filter({ has: locator({ text: 'Item 2' }) })
    expect(await card.count()).toBe(1)
    expect(await card.getById('btn_bookmark').getAttribute('bounds')).toMatchObject({ top: 110 })
  })

  it('a sibling is not inside', async () => {
    const { locator } = await setup(cards)
    expect(await locator({ resourceId: 'nav_bar' }).getById('btn_bookmark').count()).toBe(0)
  })

  it('describes the scope in errors and traces', async () => {
    const { locator } = await setup(cards)
    const target = locator({ contentDesc: 'Card' })
      .filter({ has: locator({ text: 'Item 2' }) })
      .getById('btn_bookmark')
    expect(target.description).toBe(
      "locator({ contentDesc: 'Card' }).filter({ has: locator({ text: 'Item 2' }) }) >> locator({ resourceId: 'btn_bookmark' })"
    )
  })

  it('acts on the scoped node itself, not on the first global match', async () => {
    const { locator, grpc } = await setup(cards)
    await locator({ resourceId: 'card' }).nth(1).getById('btn_bookmark').tap()
    expect(grpc.interact).toHaveBeenCalledTimes(1)
    expect(grpc.interact.mock.calls[0]![0]).toMatchObject({ node_key: 'btn_bookmark:w1/1/1', tap: true })
    expect(grpc.interact.mock.calls[0]![0].query).toBeUndefined()
  })
})

describe('matched-several-elements error', () => {
  it('lists every match with a locator that targets only it', async () => {
    const { locator } = await setup(cards)
    const err = await locator({ text: 'Saved' })
      .tap()
      .catch((e: Error) => e)
    expect(err).toBeInstanceOf(Error)
    const message = (err as Error).message
    expect(message).toContain("locator({ text: 'Saved' }) matched 2 elements:")
    expect(message).toContain("TextView text='Saved' at (0,0)-(100,50)")
    // The nav label sits under a unique id, so it gets a scoped locator.
    expect(message).toContain("→ device.getById('nav_bar').getByText('Saved')")
    // The title has nothing unique around it.
    expect(message).toContain("→ device.locator({ text: 'Saved' }).nth(1)")
  })

  it("suggests an element's own unique id first", async () => {
    const { locator } = await setup([
      node({ node_key: 'opt_a_check:w1/0', resource_id: 'opt_a_check', text: 'Option A' }),
      node({ node_key: 'opt_a_radio:w1/1', resource_id: 'opt_a_radio', text: 'Option A', visible: false }),
    ])
    const message = await locator({ text: 'Option A' })
      .tap()
      .catch((e: Error) => e.message)
    expect(message).toContain("→ device.getById('opt_a_check')")
    expect(message).toContain("→ device.getById('opt_a_radio')")
    expect(message).toContain(', not visible')
  })
})

describe('scrollIntoView()', () => {
  it('asks the daemon to reveal the element, scrolling as needed', async () => {
    const { locator, grpc } = await setup(cards)
    await locator({ resourceId: 'nav_bar' }).scrollIntoView({ timeout: 3_000 })
    expect(grpc.interact).toHaveBeenCalledWith(
      expect.objectContaining({ query: { resource_id: 'nav_bar' }, reveal: true, scroll_into_view: true })
    )
  })
})
