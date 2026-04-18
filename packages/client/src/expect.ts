import { Locator, describeQuery, callerStack } from './Locator'
import { AccessibilityNode } from './state/StateDetector'

export interface AssertOptions {
  timeout?: number
}

const DEFAULT_TIMEOUT = 5000

class LocatorAssert {
  constructor(
    private readonly locator: Locator,
    private readonly negated = false
  ) {}

  get not(): LocatorAssert {
    return new LocatorAssert(this.locator, !this.negated)
  }

  /** Retries until the element is visible (or hidden, if negated). */
  toBeVisible(opts: AssertOptions = {}): Promise<void> {
    const stack = callerStack()
    const name  = this.negated ? 'not.toBeVisible' : 'toBeVisible'
    const state = this.negated ? 'hidden' : 'visible'
    return this.assert(name, stack, () =>
      this.locator.waitFor({ state, timeout: opts.timeout ?? DEFAULT_TIMEOUT })
    )
  }

  /** Retries until the element is hidden (or visible, if negated). */
  toBeHidden(opts: AssertOptions = {}): Promise<void> {
    const stack = callerStack()
    const name  = this.negated ? 'not.toBeHidden' : 'toBeHidden'
    const state = this.negated ? 'visible' : 'hidden'
    return this.assert(name, stack, () =>
      this.locator.waitFor({ state, timeout: opts.timeout ?? DEFAULT_TIMEOUT })
    )
  }

  /** Retries until the element is enabled (node.enabled === true). */
  toBeEnabled(opts: AssertOptions = {}): Promise<void> {
    const stack = callerStack()
    const name = this.negated ? 'not.toBeEnabled' : 'toBeEnabled'
    return this.assert(name, stack, () =>
      this.retryNode(
        node => node !== undefined && (this.negated ? !node.enabled : node.enabled),
        opts.timeout ?? DEFAULT_TIMEOUT,
        name, stack,
      )
    )
  }

  /** Retries until the element is disabled (node.enabled === false). */
  toBeDisabled(opts: AssertOptions = {}): Promise<void> {
    const stack = callerStack()
    const name = this.negated ? 'not.toBeDisabled' : 'toBeDisabled'
    return this.assert(name, stack, () =>
      this.retryNode(
        node => node !== undefined && (this.negated ? node.enabled : !node.enabled),
        opts.timeout ?? DEFAULT_TIMEOUT,
        name, stack,
      )
    )
  }

  /**
   * Retries until the element's checked state matches.
   * Pass `{ checked: false }` to assert it is explicitly unchecked.
   *
   * @example
   * await expect(toggle).toBeChecked()
   * await expect(toggle).toBeChecked({ checked: false })
   * await expect(toggle).not.toBeChecked()
   */
  toBeChecked(opts: { checked?: boolean } & AssertOptions = {}): Promise<void> {
    const stack = callerStack()
    const want = opts.checked ?? true
    const name = this.negated ? 'not.toBeChecked' : want ? 'toBeChecked' : 'toBeChecked({ checked: false })'
    return this.assert(name, stack, () =>
      this.retryNode(
        node => node !== undefined && (this.negated ? node.checked !== want : node.checked === want),
        opts.timeout ?? DEFAULT_TIMEOUT,
        name, stack,
      )
    )
  }

  /**
   * Retries until the element's current value matches.
   * For text inputs: checks node.text. Accepts string or number.
   *
   * @example
   * await expect(emailInput).toHaveValue('user@example.com')
   * await expect(ageInput).toHaveValue(25)
   */
  toHaveValue(expected: string | number, opts: AssertOptions = {}): Promise<void> {
    const stack = callerStack()
    const str  = String(expected)
    const name = this.negated ? `not.toHaveValue(${JSON.stringify(str)})` : `toHaveValue(${JSON.stringify(str)})`
    return this.assert(name, stack, () =>
      this.retryNode(
        node => {
          if (node === undefined) return false
          const matches = node.text === str
          return this.negated ? !matches : matches
        },
        opts.timeout ?? DEFAULT_TIMEOUT,
        name, stack,
      )
    )
  }

  /**
   * Retries until the element's text (or content_desc) contains the expected
   * substring, matches the RegExp, or satisfies every pattern in an array.
   *
   * @example
   * await expect(label).toContainText('Welcome')
   * await expect(label).toContainText(/tick: \d+/i)
   * await expect(label).toContainText(['Hello', /world/i])
   */
  toContainText(expected: string | RegExp | Array<string | RegExp>, opts: AssertOptions = {}): Promise<void> {
    const stack    = callerStack()
    const patterns = Array.isArray(expected) ? expected : [expected]
    const name     = this.negated
      ? `not.toContainText(${describePatterns(patterns)})`
      : `toContainText(${describePatterns(patterns)})`
    return this.assert(name, stack, () =>
      this.retryNode(
        node => {
          if (node === undefined) return false
          const haystack = [node.text, node.content_desc].filter(Boolean)
          const allMatch = patterns.every(p =>
            haystack.some(s => typeof p === 'string' ? s.includes(p) : p.test(s))
          )
          return this.negated ? !allMatch : allMatch
        },
        opts.timeout ?? DEFAULT_TIMEOUT,
        name, stack,
      )
    )
  }

  /** Retries until the element's text (or content_desc) equals the expected string. */
  toHaveText(expected: string, opts: AssertOptions = {}): Promise<void> {
    const stack = callerStack()
    const name = this.negated ? `not.toHaveText("${expected}")` : `toHaveText("${expected}")`
    return this.assert(name, stack, () =>
      this.retryNode(
        node => {
          if (node === undefined) return false
          const matches = node.text === expected || node.content_desc === expected
          return this.negated ? !matches : matches
        },
        opts.timeout ?? DEFAULT_TIMEOUT,
        name, stack,
      )
    )
  }

  // ── Internals ─────────────────────────────────────────────────────────────────

  /**
   * Runs an assertion, emitting a pass or fail trace entry either way.
   * Rethrows on failure so the test still fails normally.
   */
  private async assert(name: string, stack: string, run: () => Promise<void>): Promise<void> {
    const target = describeQuery(this.locator.query)
    try {
      await run()
      this.locator.recordAction({ action: 'assert', assertion: name, target, result: 'pass' })
    } catch (err) {
      this.locator.recordAction({ action: 'assert', assertion: name, target, result: 'fail' })
      if (err instanceof Error) err.stack = `${err.message}\n${stack}`
      throw err
    }
  }

  private retryNode(
    predicate: (node: AccessibilityNode | undefined) => boolean,
    timeout: number,
    assertionName: string,
    stack: string,
  ): Promise<void> {
    const qualifier = this.negated ? '.not' : ''
    const label = `expect(${describeQuery(this.locator.query)})${qualifier}.${assertionName}`
    return this.locator.waitForNode(predicate, timeout, label, stack)
  }
}

/**
 * Create auto-retrying assertions for a Locator — default 5 seconds.
 *
 * @example
 * const loginBtn = device.locator({ text: 'Log in' })
 * await expect(loginBtn).toBeVisible()
 * await expect(loginBtn).not.toBeVisible({ timeout: 10_000 })
 * await expect(loginBtn).toHaveText('Log in')
 * await expect(label).toContainText('Welcome')
 * await expect(label).toContainText(/tick: \d+/i)
 * await expect(label).toContainText(['Hello', /world/i])
 */
export function expect(locator: Locator): LocatorAssert {
  return new LocatorAssert(locator)
}

function describePatterns(patterns: Array<string | RegExp>): string {
  const items = patterns.map(p => (typeof p === 'string' ? `"${p}"` : p.toString()))
  return patterns.length === 1 ? items[0] : `[${items.join(', ')}]`
}
