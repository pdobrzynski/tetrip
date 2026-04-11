import { EventStream } from '../session/EventStream'
import { GrpcClient } from '../transport/GrpcClient'
import { AccessibilityTree, AccessibilityNode } from './StateDetector'

export class Waiter {
  constructor(private stream: EventStream, private grpc: GrpcClient) {}

  async waitUntil(
    predicate: (tree: AccessibilityTree) => boolean,
    timeout: number,
    label?: string  // e.g. "expect(locator({ text: 'Dashboard' })).toBeVisible()"
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      let done = false

      const finish = (err?: Error) => {
        if (done) return
        done = true
        clearTimeout(timer)
        clearInterval(poll)
        this.stream.off('event', onEvent)
        err ? reject(err) : resolve()
      }

      // On timeout: fetch one last snapshot so the error shows what was on screen.
      const timer = setTimeout(async () => {
        let snapshot = ''
        try {
          const tree = await this.grpc.getTree()
          const texts = collectVisible(tree.nodes)
          snapshot = texts.length
            ? `\n\nVisible text on screen:\n  ${texts.map(t => `"${t}"`).join(', ')}`
            : '\n\nNo visible text found on screen'
        } catch { /* getTree can fail if daemon disconnected */ }

        const headline = label
          ? `Timed out after ${timeout}ms\n\n  ${label}`
          : `waitUntil timed out after ${timeout}ms`

        finish(new Error(headline + snapshot))
      }, timeout)

      const check = async () => {
        if (done) return
        const tree = await this.grpc.getTree()
        if (predicate(tree)) finish()
      }

      // After each UI event, wait 100 ms for the tree to settle before reading it.
      const onEvent = () => setTimeout(check, 100)

      // 500 ms polling fallback — catches cases where an event was missed entirely.
      const poll = setInterval(check, 500)

      this.stream.on('event', onEvent)
      check()
    })
  }
}

function collectVisible(nodes: AccessibilityNode[]): string[] {
  const out: string[] = []
  for (const n of nodes) {
    if (n.visible && n.text) out.push(n.text)
    out.push(...collectVisible(n.children ?? []))
  }
  return out
}
