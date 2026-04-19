import * as fs from 'fs'
import * as path from 'path'
import { Locator, describeQuery, callerStack } from './Locator'
import { AccessibilityNode } from './state/StateDetector'
import { Device } from './Device'
import { PNG } from 'pngjs'
import pixelmatch from 'pixelmatch'
import jpeg from 'jpeg-js'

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
 * Create auto-retrying assertions for a Locator, or visual assertions for a Device.
 *
 * @example
 * // Locator assertions (auto-retry, default 5 s)
 * await expect(device.getByText('Log in')).toBeVisible()
 * await expect(label).toContainText('Welcome')
 *
 * // Visual snapshot assertion
 * await expect(device).toHaveView('login-screen')
 */
export function expect(target: Locator): LocatorAssert
export function expect(target: Device):  DeviceAssert
export function expect(target: Locator | Device): LocatorAssert | DeviceAssert {
  if (target instanceof Device) return new DeviceAssert(target)
  return new LocatorAssert(target as Locator)
}

function describePatterns(patterns: Array<string | RegExp>): string {
  const items = patterns.map(p => (typeof p === 'string' ? `"${p}"` : p.toString()))
  return patterns.length === 1 ? items[0] : `[${items.join(', ')}]`
}

// ── Visual assertions ─────────────────────────────────────────────────────────

export interface VisualMatchOptions {
  /** pixelmatch per-pixel threshold (0–1). Default: 0.1 */
  threshold?: number
  /** Override the snapshot directory for this assertion. */
  snapshotDir?: string
}

class DeviceAssert {
  constructor(private readonly device: Device) {}

  async toHaveView(name: string, opts: VisualMatchOptions = {}): Promise<void> {
    const stack       = callerStack()
    const threshold   = opts.threshold   ?? 0.1
    const snapshotDir = opts.snapshotDir ?? process.env.MOBLIGHT_SNAPSHOT_DIR ?? 'visual-snapshots'
    const refPath     = path.resolve(snapshotDir, `${name}.png`)
    const diffDir     = path.resolve(snapshotDir, 'diff')
    const diffPath    = path.join(diffDir, `${name}.png`)

    try {
      const jpegBuf = await this.device.screenshot()
      const { data: actualRgba, width, height } = jpeg.decode(jpegBuf, { useTArray: true })

      if (!fs.existsSync(refPath) || process.env.MOBLIGHT_UPDATE_SNAPSHOTS) {
        const ref  = new PNG({ width, height })
        ref.data   = Buffer.from(actualRgba)
        fs.mkdirSync(path.dirname(refPath), { recursive: true })
        fs.writeFileSync(refPath, PNG.sync.write(ref))
        return
      }

      const refPng = PNG.sync.read(fs.readFileSync(refPath))

      if (refPng.width !== width || refPng.height !== height) {
        throw new Error(
          `toHaveView("${name}"): size mismatch — ` +
          `reference ${refPng.width}×${refPng.height}, actual ${width}×${height}`
        )
      }

      const diff    = new PNG({ width, height })
      const numDiff = pixelmatch(refPng.data, Buffer.from(actualRgba), diff.data, width, height, { threshold })

      if (numDiff > 0) {
        fs.mkdirSync(diffDir, { recursive: true })
        fs.writeFileSync(diffPath, PNG.sync.write(diff))
        const pct = ((numDiff / (width * height)) * 100).toFixed(2)
        throw new Error(
          `toHaveView("${name}"): ${numDiff} pixels differ (${pct}%). Diff → ${diffPath}`
        )
      }
    } catch (err) {
      if (err instanceof Error) err.stack = `${err.message}\n${stack}`
      throw err
    }
  }
}
