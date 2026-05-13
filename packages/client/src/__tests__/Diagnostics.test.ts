import { describe, it, expect, beforeEach } from 'vitest'
import { DiagnosticsBus } from '../diag/Diagnostics.js'
import { DiagnosticCategory } from '../generated/device.js'
import type { DiagnosticEvent } from '../generated/device.js'

describe('DiagnosticsBus', () => {
  let bus: DiagnosticsBus

  beforeEach(() => {
    bus = new DiagnosticsBus()
    bus.setEnabled(true)
  })

  it('drops events when disabled', () => {
    bus.setEnabled(false)
    bus.emitActionStarted({ action_id: 'a1', kind: 'tap', target: '' })
    expect(bus.snapshot()).toHaveLength(0)
  })

  it('records typed events in the right category', () => {
    bus.emitActionStarted({ action_id: 'a1', kind: 'tap', target: 'btn' })
    bus.emitTreeInvalidated({ reason: 'manual' })
    const snap = bus.snapshot()
    expect(snap).toHaveLength(2)
    expect(snap.find((e) => e.category === DiagnosticCategory.DIAG_ACTION)?.action_started?.kind).toBe('tap')
    expect(snap.find((e) => e.category === DiagnosticCategory.DIAG_TREE)?.tree_invalidated?.reason).toBe('manual')
  })

  it('evicts oldest events when ring buffer overflows', () => {
    // ACTION ring capacity is 1000. Emit 1100, ensure only the latest 1000 remain.
    for (let i = 0; i < 1100; i++) {
      bus.emitActionStarted({ action_id: `a${i}`, kind: 'tap', target: '' })
    }
    const actions = bus.snapshot().filter((e) => e.category === DiagnosticCategory.DIAG_ACTION)
    expect(actions).toHaveLength(1000)
    expect(actions[0]?.action_started?.action_id).toBe('a100')
    expect(actions[actions.length - 1]?.action_started?.action_id).toBe('a1099')
  })

  it('emits live events to subscribers', () => {
    const received: DiagnosticEvent[] = []
    const off = bus.on((e) => received.push(e))
    bus.emitWaitStarted({ wait_id: 'w1', kind: 'idle', target: '', timeout_ms: 100 })
    bus.emitWaitResolved({ wait_id: 'w1', success: true, reason: 'matched', duration_ns: 1_000_000 })
    off()
    bus.emitWaitStarted({ wait_id: 'w2', kind: 'node_visible', target: 'btn', timeout_ms: 1000 })
    expect(received).toHaveLength(2)
    expect(received[0]?.wait_started?.wait_id).toBe('w1')
    expect(received[1]?.wait_resolved?.wait_id).toBe('w1')
  })

  it('captures daemon mono offset only once', () => {
    expect(bus.daemonMonoOffsetNs).toBeNull()
    bus.setDaemonMonoOffsetNs(123_000)
    expect(bus.daemonMonoOffsetNs).toBe(123_000)
    bus.setDaemonMonoOffsetNs(999_999)
    expect(bus.daemonMonoOffsetNs).toBe(123_000)
  })

  it('mints monotonically increasing IDs per kind', () => {
    expect(bus.nextActionId()).toBe('ca1')
    expect(bus.nextActionId()).toBe('ca2')
    expect(bus.nextWaitId()).toBe('cw1')
    expect(bus.nextLocatorId()).toBe('cl1')
    expect(bus.nextBatchId()).toBe('cb1')
    expect(bus.nextActionId()).toBe('ca3')
  })

  it('clear() resets state', () => {
    bus.emitActionStarted({ action_id: 'a1', kind: 'tap', target: '' })
    bus.setDaemonMonoOffsetNs(500)
    bus.nextActionId()
    bus.clear()
    expect(bus.snapshot()).toHaveLength(0)
    expect(bus.daemonMonoOffsetNs).toBeNull()
    expect(bus.nextActionId()).toBe('ca1')
  })

  it('passes through raw events with source=daemon untouched', () => {
    const ev: DiagnosticEvent = {
      mono_ns: 42,
      wall_ms: 1_700_000_000_000,
      source: 'daemon',
      category: DiagnosticCategory.DIAG_TREE,
      action_started: undefined,
      action_finished: undefined,
      a11y_received: undefined,
      tree_invalidated: { reason: 'accessibility_event' },
      diff_produced: undefined,
      wait_started: undefined,
      wait_resolved: undefined,
      locator_resolved: undefined,
      batch_step: undefined,
    }
    bus.emitRaw(ev)
    expect(bus.snapshot()[0]).toBe(ev)
    expect(bus.snapshot()[0]?.source).toBe('daemon')
  })
})
