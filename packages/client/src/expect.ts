import * as fs from 'fs'
import * as path from 'path'
import { expect as vitestExpect } from 'vitest'
import { Locator, describeQuery, callerStack } from './Locator'
import { AccessibilityNode } from './state/StateDetector'
import { Device } from './Device'
import { PNG } from 'pngjs'
import pixelmatch from 'pixelmatch'
import jpeg from 'jpeg-js'

export interface AssertOptions {
  timeout?: number
}

const DEFAULT_TIMEOUT = parseInt(process.env.MOBLIGHT_EXPECT_TIMEOUT ?? '5000', 10)
const DEFAULT_VISUAL_TIMEOUT = parseInt(process.env.MOBLIGHT_VISUAL_TIMEOUT ?? '5000', 10)

class LocatorAssert {
  constructor(
    private readonly locator: Locator,
    private readonly negated = false
  ) {}

  get not(): LocatorAssert {
    return new LocatorAssert(this.locator, !this.negated)
  }

  /** Retries until the element is visible. */
  toBeVisible(opts: AssertOptions = {}): Promise<void> {
    const stack = callerStack()
    const name = this.negated ? 'not.toBeVisible' : 'toBeVisible'
    return this.assert(name, stack, () =>
      this.retryNode(
        (node) => (this.negated ? node === undefined || !node.visible : node !== undefined && node.visible),
        opts.timeout ?? DEFAULT_TIMEOUT,
        name,
        stack
      )
    )
  }

  /** Retries until the element is hidden. */
  toBeHidden(opts: AssertOptions = {}): Promise<void> {
    const stack = callerStack()
    const name = this.negated ? 'not.toBeHidden' : 'toBeHidden'
    return this.assert(name, stack, () =>
      this.retryNode(
        (node) => (this.negated ? node !== undefined && node.visible : node === undefined || !node.visible),
        opts.timeout ?? DEFAULT_TIMEOUT,
        name,
        stack
      )
    )
  }

  /** Retries until the element is enabled. */
  toBeEnabled(opts: AssertOptions = {}): Promise<void> {
    const stack = callerStack()
    const name = this.negated ? 'not.toBeEnabled' : 'toBeEnabled'
    return this.assert(name, stack, () =>
      this.retryNode(
        (node) => node !== undefined && (this.negated ? !node.enabled : node.enabled),
        opts.timeout ?? DEFAULT_TIMEOUT,
        name,
        stack
      )
    )
  }

  /** Retries until the element is disabled. */
  toBeDisabled(opts: AssertOptions = {}): Promise<void> {
    const stack = callerStack()
    const name = this.negated ? 'not.toBeDisabled' : 'toBeDisabled'
    return this.assert(name, stack, () =>
      this.retryNode(
        (node) => node !== undefined && (this.negated ? node.enabled : !node.enabled),
        opts.timeout ?? DEFAULT_TIMEOUT,
        name,
        stack
      )
    )
  }

  /**
   * Retries until the element's checked state matches.
   *
   * @example
   * await expect(toggle).toBeChecked()
   * await expect(toggle).toBeChecked({ checked: false })
   */
  toBeChecked(opts: { checked?: boolean } & AssertOptions = {}): Promise<void> {
    const stack = callerStack()
    const want = opts.checked ?? true
    const name = this.negated ? 'not.toBeChecked' : want ? 'toBeChecked' : 'toBeChecked({ checked: false })'
    return this.assert(name, stack, () =>
      this.retryNode(
        (node) => node !== undefined && (this.negated ? node.checked !== want : node.checked === want),
        opts.timeout ?? DEFAULT_TIMEOUT,
        name,
        stack
      )
    )
  }

  /**
   * Retries until the element's text equals the expected value.
   *
   * @example
   * await expect(emailInput).toHaveValue('user@example.com')
   */
  toHaveValue(expected: string | number, opts: AssertOptions = {}): Promise<void> {
    const stack = callerStack()
    const str = String(expected)
    const name = this.negated ? `not.toHaveValue(${JSON.stringify(str)})` : `toHaveValue(${JSON.stringify(str)})`
    return this.assert(name, stack, () =>
      this.retryNode(
        (node) => {
          if (node === undefined) return false
          const matches = node.text === str
          return this.negated ? !matches : matches
        },
        opts.timeout ?? DEFAULT_TIMEOUT,
        name,
        stack
      )
    )
  }

  /**
   * Retries until the element's text or content_desc contains the substring,
   * matches the RegExp, or satisfies every pattern in an array.
   *
   * @example
   * await expect(label).toContainText('Welcome')
   * await expect(label).toContainText(/tick: \d+/i)
   */
  toContainText(expected: string | RegExp | Array<string | RegExp>, opts: AssertOptions = {}): Promise<void> {
    const stack = callerStack()
    const patterns = Array.isArray(expected) ? expected : [expected]
    const name = this.negated
      ? `not.toContainText(${describePatterns(patterns)})`
      : `toContainText(${describePatterns(patterns)})`
    return this.assert(name, stack, () =>
      this.retryNode(
        (node) => {
          if (node === undefined) return false
          const haystack = [node.text, node.content_desc].filter(Boolean)
          const allMatch = patterns.every((p) =>
            haystack.some((s) => (typeof p === 'string' ? s.includes(p) : p.test(s)))
          )
          return this.negated ? !allMatch : allMatch
        },
        opts.timeout ?? DEFAULT_TIMEOUT,
        name,
        stack
      )
    )
  }

  /** Retries until the element's visible text equals the expected string. */
  toHaveText(expected: string, opts: AssertOptions = {}): Promise<void> {
    const stack = callerStack()
    const name = this.negated ? `not.toHaveText("${expected}")` : `toHaveText("${expected}")`
    return this.assert(name, stack, () =>
      this.retryNode(
        (node) => {
          if (node === undefined) return false
          const matches = node.text === expected
          return this.negated ? !matches : matches
        },
        opts.timeout ?? DEFAULT_TIMEOUT,
        name,
        stack
      )
    )
  }

  /** Retries until the element's contentDescription equals the expected string. */
  toHaveDescription(expected: string, opts: AssertOptions = {}): Promise<void> {
    const stack = callerStack()
    const name = this.negated ? `not.toHaveDescription("${expected}")` : `toHaveDescription("${expected}")`
    return this.assert(name, stack, () =>
      this.retryNode(
        (node) => {
          if (node === undefined) return false
          const matches = node.content_desc === expected
          return this.negated ? !matches : matches
        },
        opts.timeout ?? DEFAULT_TIMEOUT,
        name,
        stack
      )
    )
  }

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
    stack: string
  ): Promise<void> {
    const qualifier = this.negated ? '.not' : ''
    const label = `expect(${describeQuery(this.locator.query)})${qualifier}.${assertionName}`
    return this.locator.waitForNode(predicate, timeout, label, stack)
  }
}

/**
 * Creates auto-retrying assertions for a Locator, visual assertions for a Device,
 * or standard Vitest assertions for any other value.
 *
 * @example
 * await expect(device.getByText('Log in')).toBeVisible()
 * await expect(device).toHaveView('login-screen')
 * expect(count).toBeGreaterThan(0)
 */
function expectImpl(target: Locator): LocatorAssert
function expectImpl(target: Device): DeviceAssert
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function expectImpl(target: unknown): any
function expectImpl(target: unknown): LocatorAssert | DeviceAssert | ReturnType<typeof vitestExpect> {
  if (target instanceof Device) return new DeviceAssert(target)
  if (target instanceof Locator) return new LocatorAssert(target)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return vitestExpect(target as any)
}

export const expect = Object.assign(expectImpl, vitestExpect)

function describePatterns(patterns: Array<string | RegExp>): string {
  const items = patterns.map((p) => (typeof p === 'string' ? `"${p}"` : p.toString()))
  return patterns.length === 1 ? items[0]! : `[${items.join(', ')}]`
}

export interface VisualMatchOptions {
  /** Per-pixel threshold (0–1). Default: 0.1 */
  threshold?: number
  /** Override the snapshot directory for this assertion. */
  snapshotDir?: string
}

class DeviceAssert {
  constructor(private readonly device: Device) {}

  async toHaveView(name: string, opts: VisualMatchOptions = {}): Promise<void> {
    const stack = callerStack()
    const threshold = opts.threshold ?? parseFloat(process.env.MOBLIGHT_VISUAL_THRESHOLD ?? '0.1')

    const testFile = this.device.testFilepath
    const autoDir = testFile
      ? path.join(
          path.dirname(testFile),
          path
            .basename(testFile)
            .replace(/\.tsx?$/, '')
            .replace(/\./g, '-') + '-visual'
        )
      : 'visual-snapshots'
    const snapshotDir = opts.snapshotDir ?? process.env.MOBLIGHT_SNAPSHOT_DIR ?? autoDir
    const refPath = path.resolve(snapshotDir, `${name}.png`)

    const traceDir = process.env.MOBLIGHT_TRACE_DIR
    const diffDir = path.resolve(traceDir ? path.join(path.dirname(traceDir), 'visual-diffs') : 'visual-diffs')
    const diffPath = path.join(diffDir, `${name}.png`)

    let jpegBuf: Buffer
    let width: number
    let height: number
    let actualRgba: Uint8Array

    try {
      const screenshotPromise = this.device.screenshot()
      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`toHaveView("${name}"): screenshot timed out after ${DEFAULT_VISUAL_TIMEOUT}ms`)), DEFAULT_VISUAL_TIMEOUT)
      )
      jpegBuf = await Promise.race([screenshotPromise, timeoutPromise])
      ;({ data: actualRgba, width, height } = jpeg.decode(jpegBuf, { useTArray: true }))
    } catch (err) {
      if (err instanceof Error) err.stack = `${err.message}\n${stack}`
      throw err
    }

    if (!fs.existsSync(refPath) || process.env.MOBLIGHT_UPDATE_SNAPSHOTS) {
      const ref = new PNG({ width, height })
      ref.data = Buffer.from(actualRgba)
      fs.mkdirSync(path.dirname(refPath), { recursive: true })
      fs.writeFileSync(refPath, PNG.sync.write(ref))
      this.device.recordAction({ action: 'visualAssert', name, result: 'pass' })
      return
    }

    const refPng = PNG.sync.read(fs.readFileSync(refPath))

    if (refPng.width !== width || refPng.height !== height) {
      const msg = `toHaveView("${name}"): size mismatch — reference ${refPng.width}×${refPng.height}, actual ${width}×${height}`
      this.device.recordAction({ action: 'visualAssert', name, result: 'fail' })
      const err = new Error(msg)
      err.stack = `${msg}\n${stack}`
      throw err
    }

    const diff = new PNG({ width, height })
    const numDiff = pixelmatch(refPng.data, Buffer.from(actualRgba), diff.data, width, height, { threshold })

    if (numDiff > 0) {
      const diffBuf = PNG.sync.write(diff)
      const diffPct = ((numDiff / (width * height)) * 100).toFixed(2)
      const diffDataUrl = `data:image/png;base64,${diffBuf.toString('base64')}`
      fs.mkdirSync(diffDir, { recursive: true })
      fs.writeFileSync(diffPath, diffBuf)
      this.device.recordAction({ action: 'visualAssert', name, result: 'fail', numDiff, diffPct, diffDataUrl })
      const msg = `toHaveView("${name}"): ${numDiff} pixels differ (${diffPct}%). Diff → ${diffPath}`
      const err = new Error(msg)
      err.stack = `${msg}\n${stack}`
      throw err
    }

    this.device.recordAction({ action: 'visualAssert', name, result: 'pass' })
  }
}
