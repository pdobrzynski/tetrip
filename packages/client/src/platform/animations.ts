import { execAdb } from '../transport/adb.js'
import { settingValue } from './system.js'

/** The three Developer options animation scales. */
export const ANIMATION_SETTINGS = ['window_animation_scale', 'transition_animation_scale', 'animator_duration_scale']

/**
 * Sets every animation scale on `serial` to 0 and returns a function that puts
 * the previous values back (deleting the ones that were unset).
 */
export async function disableAnimations(serial: string): Promise<() => Promise<void>> {
  const { stdout } = await execAdb([
    '-s',
    serial,
    'shell',
    ANIMATION_SETTINGS.map((s) => `settings get global ${s}`).join('; '),
  ])
  const previous = stdout.split(/\r?\n/).slice(0, ANIMATION_SETTINGS.length).map(settingValue)
  await execAdb(['-s', serial, 'shell', ANIMATION_SETTINGS.map((s) => `settings put global ${s} 0`).join('; ')])
  return async () => {
    const restore = ANIMATION_SETTINGS.map((s, i) =>
      previous[i] == null ? `settings delete global ${s}` : `settings put global ${s} ${previous[i]}`
    )
    await execAdb(['-s', serial, 'shell', restore.join('; ')])
  }
}
