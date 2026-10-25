import { describe, it, expect, vi, beforeEach } from 'vitest'

const calls: string[] = []

vi.mock('../transport/adb.js', () => ({
  execAdb: vi.fn(async (args: string[]) => {
    calls.push(args[3]!)
    return { stdout: args[3]!.startsWith('settings get') ? '0.5\nnull\n1.0\n' : '', stderr: '' }
  }),
}))

const { disableAnimations } = await import('../platform/animations.js')

describe('disableAnimations', () => {
  beforeEach(() => {
    calls.length = 0
  })

  it('zeroes every scale, then restores the previous values', async () => {
    const restore = await disableAnimations('emulator-5554')
    expect(calls[1]).toBe(
      'settings put global window_animation_scale 0; settings put global transition_animation_scale 0; settings put global animator_duration_scale 0'
    )

    await restore()
    expect(calls[2]).toBe(
      'settings put global window_animation_scale 0.5; settings delete global transition_animation_scale; settings put global animator_duration_scale 1.0'
    )
  })
})
