import * as fs from 'fs'
import * as path from 'path'
import { expect as vitestExpect } from 'vitest'
import { Locator, describeQuery, callerStack } from './Locator.js'
import { envNumber } from './utils/env.js'
import { AccessibilityNode } from './state/StateDetector.js'
import { Device } from './Device.js'
import { ApiResponse, bodyPreview } from './api/RequestClient.js'
import { userError } from './utils/userError.js'
import { slug } from './utils/slug.js'
import { CAPTURE_VIEW, RECORD_ACTION, WAIT_FOR_CONTROL, WAIT_FOR_NODE, getTestFilepath } from './internal.js'
import { PNG } from 'pngjs'
import pixelmatch from 'pixelmatch'
import jpeg from 'jpeg-js'

export interface AssertOptions {
  timeout?: number
}

const DEFAULT_TIMEOUT = envNumber('TETRIP_EXPECT_TIMEOUT', 5000)
const DEFAULT_VISUAL_TIMEOUT = envNumber('TETRIP_VISUAL_TIMEOUT', 5000)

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

  /**
   * Retries until the element is enabled. Like `toBeChecked`, reads the state
   * of the control the element belongs to.
   */
  toBeEnabled(opts: AssertOptions = {}): Promise<void> {
    const stack = callerStack()
    const name = this.negated ? 'not.toBeEnabled' : 'toBeEnabled'
    return this.assert(name, stack, () =>
      this.retryControl(
        (control) => control !== undefined && (this.negated ? !control.enabled : control.enabled),
        opts.timeout ?? DEFAULT_TIMEOUT,
        name,
        stack
      )
    )
  }

  /** Retries until the element is disabled - the control it belongs to, as in `toBeChecked`. */
  toBeDisabled(opts: AssertOptions = {}): Promise<void> {
    const stack = callerStack()
    const name = this.negated ? 'not.toBeDisabled' : 'toBeDisabled'
    return this.assert(name, stack, () =>
      this.retryControl(
        (control) => control !== undefined && (this.negated ? control.enabled : !control.enabled),
        opts.timeout ?? DEFAULT_TIMEOUT,
        name,
        stack
      )
    )
  }

  /**
   * Retries until the element's checked state matches. The state is read from
   * the control the element belongs to - the node a screen reader stops on -
   * so the label of a Compose checkbox row, radio option or toggle card can
   * be the locator. That control must be checkable, in every form of the
   * assertion: on anything else it fails rather than reading "not checked".
   *
   * @example
   * await expect(toggle).toBeChecked()
   * await expect(device.getByText('Dark mode')).toBeChecked({ checked: false })
   */
  toBeChecked(opts: { checked?: boolean } & AssertOptions = {}): Promise<void> {
    const stack = callerStack()
    const want = opts.checked ?? true
    const name = this.negated ? 'not.toBeChecked' : want ? 'toBeChecked' : 'toBeChecked({ checked: false })'
    return this.assert(name, stack, () =>
      this.retryControl(
        (control) =>
          control?.checkable === true && (this.negated ? control.checked !== want : control.checked === want),
        opts.timeout ?? DEFAULT_TIMEOUT,
        name,
        stack,
        { checkable: true }
      )
    )
  }

  /**
   * Retries until the element's selected state matches - selected tabs,
   * navigation items and chips. Like `toBeChecked`, reads the state of the
   * control the element belongs to, so a tab's label can be the locator.
   *
   * @example
   * await expect(device.getById('tab_saved')).toBeSelected()
   * await expect(device.getByText('Home')).toBeSelected({ selected: false })
   */
  toBeSelected(opts: { selected?: boolean } & AssertOptions = {}): Promise<void> {
    const stack = callerStack()
    const want = opts.selected ?? true
    const name = this.negated ? 'not.toBeSelected' : want ? 'toBeSelected' : 'toBeSelected({ selected: false })'
    return this.assert(name, stack, () =>
      this.retryControl(
        (control) => control !== undefined && (this.negated ? control.selected !== want : control.selected === want),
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
      this.locator[RECORD_ACTION]({ action: 'assert', assertion: name, target, result: 'pass' })
    } catch (err) {
      this.locator[RECORD_ACTION]({ action: 'assert', assertion: name, target, result: 'fail' })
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
    return this.locator[WAIT_FOR_NODE](predicate, timeout, label, stack)
  }

  private retryControl(
    predicate: (control: AccessibilityNode | undefined) => boolean,
    timeout: number,
    assertionName: string,
    stack: string,
    opts: { checkable?: boolean } = {}
  ): Promise<void> {
    const qualifier = this.negated ? '.not' : ''
    const label = `expect(${describeQuery(this.locator.query)})${qualifier}.${assertionName}`
    return this.locator[WAIT_FOR_CONTROL](predicate, timeout, label, stack, opts)
  }
}

/** Assertions on a response to a request the test sent. They check it at once - no retrying. */
class ResponseAssert {
  constructor(
    private readonly response: ApiResponse,
    private readonly negated = false
  ) {}

  get not(): ResponseAssert {
    return new ResponseAssert(this.response, !this.negated)
  }

  /** The status is 2xx. */
  toBeOK(): void {
    this.check('toBeOK()', this.response.ok, callerStack())
  }

  toHaveStatus(status: number): void {
    this.check(`toHaveStatus(${status})`, this.response.status === status, callerStack())
  }

  /** The header is present - with `value`, equal to it or matching it. Names are case-insensitive. */
  toHaveHeader(name: string, value?: string | RegExp): void {
    const actual = this.response.headers[name.toLowerCase()]
    const pass =
      actual !== undefined &&
      (value === undefined || (typeof value === 'string' ? actual === value : value.test(actual)))
    const expected = value === undefined ? '' : `, ${typeof value === 'string' ? `'${value}'` : value}`
    const got = actual === undefined ? `no ${name.toLowerCase()} header` : `${name.toLowerCase()}: ${actual}`
    this.check(`toHaveHeader('${name}'${expected})`, pass, callerStack(), got)
  }

  /**
   * The body is JSON containing `expected`: objects match on the properties
   * `expected` names, arrays element by element.
   *
   * @example
   * expect(res).toHaveJSON({ title: 'Dune', author: { name: 'Frank Herbert' } })
   */
  toHaveJSON(expected: unknown): void {
    const stack = callerStack()
    let actual: unknown
    try {
      actual = JSON.parse(this.response.text())
    } catch {
      this.check('toHaveJSON(…)', false, stack, 'the body is not JSON')
      return
    }
    let mismatch: string | undefined
    try {
      if (typeof expected === 'object' && expected !== null) vitestExpect(actual).toMatchObject(expected)
      else vitestExpect(actual).toEqual(expected)
    } catch (err) {
      mismatch = err instanceof Error ? err.message : String(err)
    }
    this.check('toHaveJSON(…)', mismatch === undefined, stack, mismatch)
  }

  private check(assertion: string, pass: boolean, stack: string, detail?: string): void {
    if (pass !== this.negated) return
    const { request, status, statusText } = this.response
    const lines = [
      `expect(response)${this.negated ? '.not' : ''}.${assertion}`,
      '',
      `${request.method} ${request.url} -> ${status} ${statusText}`.trimEnd(),
      ...(detail && !this.negated ? [detail] : []),
      `Body: ${bodyPreview(this.response.text())}`,
    ]
    throw userError(lines.join('\n'), stack)
  }
}

/**
 * Creates auto-retrying assertions for a Locator, visual assertions for a Device,
 * assertions on a response the test got (`request` fixture),
 * or standard Vitest assertions for any other value.
 *
 * @example
 * await expect(device.getByText('Log in')).toBeVisible()
 * await expect(device).toHaveView('login-screen')
 * expect(count).toBeGreaterThan(0)
 */
function expectImpl(target: Locator): LocatorAssert
function expectImpl(target: Device): DeviceAssert
function expectImpl(target: ApiResponse): ResponseAssert
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function expectImpl(target: unknown): any
function expectImpl(target: unknown): LocatorAssert | DeviceAssert | ResponseAssert | ReturnType<typeof vitestExpect> {
  if (target instanceof Device) return new DeviceAssert(target)
  if (target instanceof ApiResponse) return new ResponseAssert(target)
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
  /** Per-pixel colour tolerance (0-1) passed to pixelmatch. Default 0.1, or TETRIP_VISUAL_THRESHOLD. */
  threshold?: number
  /** Number of differing pixels allowed before the assertion fails. Default 0. */
  maxDiffPixels?: number
  /** Share of differing pixels (0-1) allowed before the assertion fails. Default 0. */
  maxDiffPixelRatio?: number
  /** Elements to leave out of the comparison (clocks, avatars, ads); every match is painted over. */
  mask?: Locator[]
  /** Compare the status and navigation bars too - left out by default: the clock and icons change. */
  includeSystemBars?: boolean
  snapshotDir?: string
}

type Rect = { left: number; top: number; right: number; bottom: number }

/** Colour masked regions are painted with, in the baseline and the screenshot alike. */
const MASK_RGBA = [255, 0, 255, 255] as const

/** Paints `rects` over an RGBA image in place, clipped to the image. */
export function paintMasks(rgba: Uint8Array, width: number, height: number, rects: Rect[]): void {
  for (const r of rects) {
    const x0 = Math.max(0, Math.floor(r.left))
    const x1 = Math.min(width, Math.ceil(r.right))
    const y0 = Math.max(0, Math.floor(r.top))
    const y1 = Math.min(height, Math.ceil(r.bottom))
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) rgba.set(MASK_RGBA, (y * width + x) * 4)
    }
  }
}

/** True when `numDiff` of `total` pixels is within the allowed difference. */
export function withinTolerance(
  numDiff: number,
  total: number,
  opts: Pick<VisualMatchOptions, 'maxDiffPixels' | 'maxDiffPixelRatio'>
): boolean {
  return numDiff <= (opts.maxDiffPixels ?? 0) || numDiff / total <= (opts.maxDiffPixelRatio ?? 0)
}

/**
 * A missing baseline is written and passes locally, so the first run records
 * it. On CI it fails: a baseline nobody reviewed would make the check pass
 * forever. TETRIP_UPDATE_SNAPSHOTS writes it anywhere.
 */
function mayWriteMissingBaseline(): boolean {
  return Boolean(process.env.TETRIP_UPDATE_SNAPSHOTS) || !process.env.CI
}

async function maskRects(locators: Locator[]): Promise<Rect[]> {
  const rects: Rect[] = []
  for (const locator of locators) {
    for (const match of await locator.all()) {
      const bounds = await match.getAttribute('bounds')
      if (bounds) rects.push(bounds)
    }
  }
  return rects
}

class DeviceAssert {
  constructor(private readonly device: Device) {}

  async toHaveView(name: string, opts: VisualMatchOptions = {}): Promise<void> {
    const stack = callerStack()
    const threshold = opts.threshold ?? envNumber('TETRIP_VISUAL_THRESHOLD', 0.1)

    const testFile = getTestFilepath(this.device)
    const fileDir = testFile
      ? path
          .basename(testFile)
          .replace(/\.tsx?$/, '')
          .replace(/\./g, '-') + '-visual'
      : 'visual-snapshots'
    const autoDir = testFile ? path.join(path.dirname(testFile), fileDir) : fileDir
    const snapshotDir = opts.snapshotDir ?? process.env.TETRIP_SNAPSHOT_DIR ?? autoDir

    const fail = (msg: string, extra: { numDiff?: number; diffPct?: string; diffDataUrl?: string } = {}): never => {
      this.device[RECORD_ACTION]({ action: 'visualAssert', name, result: 'fail', ...extra })
      const err = new Error(msg)
      err.stack = `${msg}\n${stack}`
      throw err
    }

    let width: number
    let height: number
    let actualRgba: Uint8Array
    let masks: Rect[]

    try {
      masks = await maskRects(opts.mask ?? [])
      const capture = async () => {
        const view = await this.device[CAPTURE_VIEW](DEFAULT_VISUAL_TIMEOUT)
        const frame = jpeg.decode(view.jpeg, { useTArray: true })
        const frameMasks = opts.includeSystemBars ? masks : [...masks, ...view.systemBars]
        paintMasks(frame.data, frame.width, frame.height, frameMasks)
        return { ...frame, masks: frameMasks }
      }
      // The screen is compared once two captures in a row match: a fade or
      // slide between screens changes no element, so the tree says nothing
      // about it. One that never stops changing (a spinner) is compared as it
      // was last seen.
      const deadline = Date.now() + DEFAULT_VISUAL_TIMEOUT
      let frame = await capture()
      for (;;) {
        if (Date.now() >= deadline) break
        const next = await capture()
        const same =
          next.width === frame.width &&
          next.height === frame.height &&
          pixelmatch(frame.data, next.data, null, next.width, next.height, { threshold }) === 0
        frame = next
        if (same) break
      }
      ;({ data: actualRgba, width, height } = frame)
      masks = frame.masks
    } catch (err) {
      if (err instanceof Error) err.stack = `${err.message}\n${stack}`
      throw err
    }

    // One baseline per device model and screen size: the same view renders
    // differently on another phone, so a pool of mixed devices keeps one each.
    const file = `${name}-${slug(this.device.info.model || 'device')}-${width}x${height}.png`
    const refPath = path.resolve(snapshotDir, file)
    // One folder per test file, like the baselines: same-named views in
    // different files do not overwrite each other's diffs.
    const traceDir = process.env.TETRIP_TRACE_DIR
    const diffRoot = path.resolve(traceDir ? path.join(path.dirname(traceDir), 'visual-diffs') : 'visual-diffs')
    const diffDir = path.join(diffRoot, fileDir)
    const diffPath = path.join(diffDir, file)

    if (!fs.existsSync(refPath) || process.env.TETRIP_UPDATE_SNAPSHOTS) {
      if (!mayWriteMissingBaseline()) {
        fail(
          `toHaveView("${name}"): no baseline for this device (${this.device.info.model}, ${width}×${height}) at ${refPath}. ` +
            'Record it locally (or run with TETRIP_UPDATE_SNAPSHOTS=1) and commit it.'
        )
      }
      const ref = new PNG({ width, height })
      ref.data = Buffer.from(actualRgba)
      fs.mkdirSync(path.dirname(refPath), { recursive: true })
      fs.writeFileSync(refPath, PNG.sync.write(ref))
      this.device[RECORD_ACTION]({ action: 'visualAssert', name, result: 'pass' })
      return
    }

    const refPng = PNG.sync.read(fs.readFileSync(refPath))

    if (refPng.width !== width || refPng.height !== height) {
      fail(
        `toHaveView("${name}"): size mismatch - reference ${refPng.width}×${refPng.height}, actual ${width}×${height}. ` +
          `Re-record ${refPath} with TETRIP_UPDATE_SNAPSHOTS=1.`
      )
    }

    paintMasks(refPng.data, width, height, masks)
    const diff = new PNG({ width, height })
    const numDiff = pixelmatch(refPng.data, Buffer.from(actualRgba), diff.data, width, height, { threshold })

    if (!withinTolerance(numDiff, width * height, opts)) {
      const diffBuf = PNG.sync.write(diff)
      const diffPct = ((numDiff / (width * height)) * 100).toFixed(2)
      const diffDataUrl = `data:image/png;base64,${diffBuf.toString('base64')}`
      fs.mkdirSync(diffDir, { recursive: true })
      fs.writeFileSync(diffPath, diffBuf)
      fail(`toHaveView("${name}"): ${numDiff} pixels differ (${diffPct}%). Diff → ${diffPath}`, {
        numDiff,
        diffPct,
        diffDataUrl,
      })
    }

    this.device[RECORD_ACTION]({ action: 'visualAssert', name, result: 'pass' })
  }
}
