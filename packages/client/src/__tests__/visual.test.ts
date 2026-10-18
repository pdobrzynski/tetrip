import { describe, it, expect } from 'vitest'
import { paintMasks, withinTolerance } from '../expect.js'

describe('withinTolerance', () => {
  it('fails on any differing pixel by default', () => {
    expect(withinTolerance(0, 1000, {})).toBe(true)
    expect(withinTolerance(1, 1000, {})).toBe(false)
  })

  it('allows up to maxDiffPixels', () => {
    expect(withinTolerance(50, 1000, { maxDiffPixels: 50 })).toBe(true)
    expect(withinTolerance(51, 1000, { maxDiffPixels: 50 })).toBe(false)
  })

  it('allows up to maxDiffPixelRatio', () => {
    expect(withinTolerance(10, 1000, { maxDiffPixelRatio: 0.01 })).toBe(true)
    expect(withinTolerance(11, 1000, { maxDiffPixelRatio: 0.01 })).toBe(false)
  })
})

describe('paintMasks', () => {
  const pixel = (rgba: Uint8Array, width: number, x: number, y: number) =>
    Array.from(rgba.slice((y * width + x) * 4, (y * width + x) * 4 + 4))

  it('paints the masked region and leaves the rest alone', () => {
    const rgba = new Uint8Array(4 * 4 * 4)
    paintMasks(rgba, 4, 4, [{ left: 1, top: 1, right: 3, bottom: 3 }])
    expect(pixel(rgba, 4, 1, 1)).toEqual([255, 0, 255, 255])
    expect(pixel(rgba, 4, 2, 2)).toEqual([255, 0, 255, 255])
    expect(pixel(rgba, 4, 0, 0)).toEqual([0, 0, 0, 0])
    expect(pixel(rgba, 4, 3, 3)).toEqual([0, 0, 0, 0])
  })

  it('clips regions that reach past the image', () => {
    const rgba = new Uint8Array(4 * 4 * 4)
    paintMasks(rgba, 4, 4, [{ left: -10, top: 2, right: 100, bottom: 100 }])
    expect(pixel(rgba, 4, 0, 3)).toEqual([255, 0, 255, 255])
    expect(pixel(rgba, 4, 0, 1)).toEqual([0, 0, 0, 0])
  })
})
