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

/**
 * Locators over a tree that `onScroll` replaces: it gets the scrolled node_key
 * and direction and returns the new nodes, or null when that list is at its end.
 */
async function scrollSetup(
  initial: AccessibilityNode[],
  onScroll: (nodeKey: string, forward: boolean, nodes: AccessibilityNode[]) => AccessibilityNode[] | null
) {
  let nodes = initial
  const grpc = {
    getTree: () => Promise.resolve({ nodes }),
    scroll: vi.fn(async ({ node_key, forward }: { node_key: string; forward: boolean }) => {
      const next = onScroll(node_key, forward, nodes)
      if (next) nodes = next
      cache.invalidate()
      return { ...ok, success: next !== null }
    }),
  }
  const cache = new TreeCache(grpc as unknown as GrpcClient)
  await cache.get()
  const waiter = {
    nextChange: vi.fn((ms: number) => new Promise((r) => setTimeout(r, ms))),
  } as unknown as Waiter
  const locator = (q: LocatorQuery) => new Locator(q, waiter, cache, grpc as unknown as GrpcClient)
  return {
    locator,
    grpc,
    scrolled: () => grpc.scroll.mock.calls.map(([c]) => `${c.node_key} ${c.forward ? '>' : '<'}`),
  }
}

// A feed holding one card, whose topic chips scroll sideways in a row of their own.
const feed = node({
  node_key: 'feed:w1/0',
  resource_id: 'feed',
  scrollable: true,
  bounds: { left: 0, top: 0, right: 1000, bottom: 2000 },
})
const card = node({
  node_key: 'android.view.View:w1/0/0',
  content_desc: 'Card',
  bounds: { left: 0, top: 0, right: 1000, bottom: 500 },
})
const chipRow = node({
  node_key: 'android.view.View:w1/0/0/1',
  scrollable: true,
  bounds: { left: 0, top: 400, right: 1000, bottom: 450 },
})
const chip3 = node({
  node_key: 'topicTag:3:w1/0/0/1/3',
  resource_id: 'topicTag:3',
  bounds: { left: 800, top: 400, right: 950, bottom: 450 },
})
const button = node({
  node_key: 'btn_more:w1/0/0/2',
  resource_id: 'btn_more',
  bounds: { left: 0, top: 450, right: 200, bottom: 500 },
})

describe('an action on an element the client resolves', () => {
  it('resolves the locator again when the daemon says the key it was sent is gone', async () => {
    // The Interests list is child 2 while the previous screen is still in the
    // tree, and child 1 once it leaves: every key under it shifts.
    const toggle = (path: string) => node({ node_key: `toggle:${path}`, resource_id: 'toggle' })
    let nodes = [
      node({ node_key: 'android.view.View:w1/1', content_desc: 'For you' }),
      node({ node_key: 'list:w1/2', resource_id: 'list' }),
      toggle('w1/2/6'),
    ]
    const grpc = {
      getTree: () => Promise.resolve({ nodes }),
      interact: vi.fn(async ({ node_key }: { node_key?: string }) => {
        if (node_key !== 'toggle:w1/2/6') return ok
        nodes = [node({ node_key: 'list:w1/1', resource_id: 'list' }), toggle('w1/1/6')]
        cache.invalidate()
        return { ...ok, success: false, target_gone: true }
      }),
    }
    const cache = new TreeCache(grpc as unknown as GrpcClient)
    await cache.get()
    const waiter = { nextChange: vi.fn().mockResolvedValue(undefined) } as unknown as Waiter
    const list = new Locator({ resourceId: 'list' }, waiter, cache, grpc as unknown as GrpcClient)

    await list.getById('toggle').tap({ timeout: 1_000 })

    expect(grpc.interact.mock.calls.map(([r]) => r.node_key)).toEqual(['toggle:w1/2/6', 'toggle:w1/1/6'])
    expect(grpc.interact.mock.calls[1]![0]).toMatchObject({ node_check: { resource_id: 'toggle' } })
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

  it('inside a parent, scrolls the list in the parent rather than the one around it', async () => {
    const { locator, scrolled } = await scrollSetup([feed, card, chipRow], (key, _forward, nodes) =>
      key === chipRow.node_key ? [...nodes, chip3] : nodes
    )
    await locator({ contentDesc: 'Card' }).getById('topicTag:3').scrollIntoView({ timeout: 3_000 })
    expect(scrolled()).toEqual([`${chipRow.node_key} >`])
  })

  it('scrolls the list around the parent when the parent has none', async () => {
    const { locator, scrolled } = await scrollSetup([feed, card], (key, _forward, nodes) =>
      key === feed.node_key ? [...nodes, button] : nodes
    )
    await locator({ contentDesc: 'Card' }).getById('btn_more').scrollIntoView({ timeout: 3_000 })
    expect(scrolled()).toEqual([`${feed.node_key} >`])
  })

  it('after the list in the parent ends both ways, scrolls the list around it', async () => {
    const { locator, scrolled } = await scrollSetup([feed, card, chipRow], (key, _forward, nodes) =>
      key === chipRow.node_key ? null : [...nodes, button]
    )
    await locator({ contentDesc: 'Card' }).getById('btn_more').scrollIntoView({ timeout: 3_000 })
    expect(scrolled()).toEqual([`${chipRow.node_key} >`, `${chipRow.node_key} <`, `${feed.node_key} >`])
  })

  it('fails once the parent has scrolled out of view both ways without the element', async () => {
    const { locator, scrolled } = await scrollSetup([feed, card], (_key, _forward, nodes) =>
      nodes.includes(card) ? [feed] : [feed, card]
    )
    await expect(
      locator({ contentDesc: 'Card' }).getById('btn_more').scrollIntoView({ timeout: 3_000 })
    ).rejects.toThrow("locator({ contentDesc: 'Card' }) scrolled out of view both ways without it")
    expect(scrolled()).toEqual([`${feed.node_key} >`, `${feed.node_key} <`, `${feed.node_key} <`])
  })
})
