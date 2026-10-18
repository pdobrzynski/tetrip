import { describe, it, expect } from 'vitest'
import { defaultShouldRetry } from '../fixtures.js'

// ── non-Error values → never retry ───────────────────────────────────────────

describe('defaultShouldRetry() - non-Error inputs', () => {
  it('returns false for null', () => {
    expect(defaultShouldRetry(null)).toBe(false)
  })

  it('returns false for a plain string', () => {
    expect(defaultShouldRetry('timed out')).toBe(false)
  })

  it('returns false for a plain object', () => {
    expect(defaultShouldRetry({ message: 'UNAVAILABLE' })).toBe(false)
  })

  it('returns false for undefined', () => {
    expect(defaultShouldRetry(undefined)).toBe(false)
  })
})

// ── assertion errors → real failures, do not retry ───────────────────────────

describe('defaultShouldRetry() - assertion errors', () => {
  it('returns false for an Error with name AssertionError', () => {
    const err = new Error('expected true')
    err.name = 'AssertionError'
    expect(defaultShouldRetry(err)).toBe(false)
  })
})

// ── reset() failure → do not retry ───────────────────────────────────────────

describe('defaultShouldRetry() - reset() failures', () => {
  it('returns false when message starts with "reset() failed"', () => {
    expect(defaultShouldRetry(new Error('reset() failed: device disconnected'))).toBe(false)
  })

  it('returns false when message is exactly "reset() failed"', () => {
    expect(defaultShouldRetry(new Error('reset() failed'))).toBe(false)
  })

  it('does not block errors that merely contain "reset() failed" mid-message', () => {
    // "startsWith" means a prefix match only - mid-string occurrences are not excluded
    expect(defaultShouldRetry(new Error('wrapped: reset() failed here'))).toBe(false)
  })
})

// ── element / assertion timeouts → may be a real failure, no retry ───────────

describe('defaultShouldRetry() - element and assertion timeouts', () => {
  it('returns false for an element that never became actionable', () => {
    const msg = "tap(): locator({ resourceId: 'btn_login' }) - Timed out after 5000ms: element not found"
    expect(defaultShouldRetry(new Error(msg))).toBe(false)
  })

  it('returns false for an expect() that timed out', () => {
    const msg = "Timed out after 5000ms\n\n  expect(locator({ text: 'Home' })).toBeVisible"
    expect(defaultShouldRetry(new Error(msg))).toBe(false)
  })

  it('returns false for waitForEvent / idle timeouts', () => {
    expect(defaultShouldRetry(new Error("waitForEvent('NAVIGATION') timed out after 15000ms"))).toBe(false)
    expect(defaultShouldRetry(new Error('device.idle() timed out after 5000ms'))).toBe(false)
  })
})

// ── gRPC transport errors → transient, retry ─────────────────────────────────

describe('defaultShouldRetry() - gRPC transport errors', () => {
  it('returns true for UNAVAILABLE', () => {
    expect(defaultShouldRetry(new Error('14 UNAVAILABLE: Connection refused'))).toBe(true)
  })

  it('returns true for DEADLINE_EXCEEDED', () => {
    expect(defaultShouldRetry(new Error('4 DEADLINE_EXCEEDED: timeout'))).toBe(true)
  })
})

// ── ADB / daemon connection errors → transient, retry ────────────────────────

describe('defaultShouldRetry() - connection errors', () => {
  it('returns true for "Could not connect"', () => {
    expect(defaultShouldRetry(new Error('Could not connect to daemon on port 7777'))).toBe(true)
  })
})

// ── generic errors → real failures, do not retry ─────────────────────────────

describe('defaultShouldRetry() - generic errors', () => {
  it('returns false for a plain Error with an unrecognised message', () => {
    expect(defaultShouldRetry(new Error('something went wrong'))).toBe(false)
  })

  it('returns false for TypeError', () => {
    expect(defaultShouldRetry(new TypeError('cannot read property of undefined'))).toBe(false)
  })

  it('returns false for RangeError', () => {
    expect(defaultShouldRetry(new RangeError('index out of range'))).toBe(false)
  })
})
