import { describe, it, expect } from 'vitest'
import { eventTypes } from '../session/EventStream.js'
import type { UIEvent, NodeDiff } from '../session/EventStream.js'
import type { AccessibilityNode } from '../state/StateDetector.js'

function diff(kind: NodeDiff['kind'], key: string): NodeDiff {
  return { kind, key, node: { node_key: key } as AccessibilityNode }
}

function event(type: UIEvent['type'], diffs: NodeDiff[]): UIEvent {
  return { type, source_id: '', text: '', timestamp: '0', diffs, base_version: 1, tree_version: 2 }
}

describe('eventTypes()', () => {
  it('includes NODE_APPEARED for a screen change typed NODE_DISAPPEARED', () => {
    // login → dashboard on device: old screen removed and new screen added in one batch.
    const ev = event('NODE_DISAPPEARED', [diff('REMOVED', 'btn_login:0/4'), diff('ADDED', 'screen_dashboard:0/0')])
    expect(eventTypes(ev)).toEqual(['NODE_DISAPPEARED', 'NODE_APPEARED'])
  })

  it('includes NODE_DISAPPEARED for a NAVIGATION event that removed nodes', () => {
    const ev = event('NAVIGATION', [diff('ADDED', 'screen_forms:0/0'), diff('REMOVED', 'screen_dashboard:0/0')])
    expect(eventTypes(ev)).toEqual(['NAVIGATION', 'NODE_APPEARED', 'NODE_DISAPPEARED'])
  })

  it('returns only the event type when the diffs add nothing beyond it', () => {
    expect(eventTypes(event('NODE_APPEARED', [diff('ADDED', 'a')]))).toEqual(['NODE_APPEARED'])
    expect(eventTypes(event('TEXT_CHANGED', [diff('CHANGED', 'a')]))).toEqual(['TEXT_CHANGED'])
    expect(eventTypes(event('FRAME_STABLE', []))).toEqual(['FRAME_STABLE'])
  })
})
