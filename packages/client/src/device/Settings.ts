import {
  Orientation,
  ROTATION,
  parseNightMode,
  parseTopActivityState,
  parseKeyguardShowing,
  parseWakefulness,
  settingValue,
} from '../platform/system.js'
import { DeviceContext, awaitConfiguration, pollShell, restoreSetting } from './context.js'

/** How long a device setting (dark mode, font size) may take to reach every app - several seconds on a slow emulator. */
export const CONFIG_TIMEOUT_MS = 15_000

/** Screen orientation, lock, dark mode and font size - each restored after the test. */
export class Settings {
  constructor(private readonly ctx: DeviceContext) {}

  async rotate(stack: string, orientation: Orientation, timeout: number): Promise<void> {
    const { tunnel, restore } = this.ctx
    const startedAt = Date.now()
    const rotation = ROTATION[orientation]
    const [auto, user, displays] = await Promise.all([
      tunnel.shell('settings', 'get', 'system', 'accelerometer_rotation'),
      tunnel.shell('settings', 'get', 'system', 'user_rotation'),
      tunnel.shell('dumpsys', 'window', 'displays'),
    ])
    const before = /mRotation=(\d)/.exec(displays)?.[1] ?? settingValue(user) ?? '0'
    await restore.register({
      key: 'rotation',
      // Rotate back with auto-rotate still off, and turn it back on only once
      // the display has turned: a phone lying flat reports no new orientation,
      // so auto-rotate switched on first would keep the display where it is.
      undo: [
        { shell: ['settings', 'put', 'system', 'user_rotation', before] },
        {
          shell: [
            'sh',
            '-c',
            `i=0; while [ $i -lt 50 ]; do dumpsys window displays | grep "mRotation=${before}" >/dev/null && exit 0; sleep 0.1; i=$((i+1)); done`,
          ],
        },
        restoreSetting('system', 'accelerometer_rotation', settingValue(auto)),
        restoreSetting('system', 'user_rotation', settingValue(user)),
      ],
    })
    await tunnel.shell('settings', 'put', 'system', 'accelerometer_rotation', '0')
    await tunnel.shell('settings', 'put', 'system', 'user_rotation', String(rotation))
    await awaitConfiguration(
      this.ctx,
      { rotation },
      timeout,
      `rotate('${orientation}'): the display did not rotate within ${timeout}ms - does the app lock its orientation?`,
      stack
    )
    this.ctx.treeCache.invalidate()
    this.ctx.emitSystem('rotate', orientation, startedAt)
  }

  async lock(stack: string, timeout: number): Promise<void> {
    const startedAt = Date.now()
    await this.ctx.restore.register({
      key: 'screen lock',
      undo: [{ shell: ['input', 'keyevent', 'KEYCODE_WAKEUP'] }, { shell: ['wm', 'dismiss-keyguard'] }],
    })
    await this.ctx.tunnel.shell('input', 'keyevent', 'KEYCODE_SLEEP')
    // The screen reports "Dozing" before the app is paused; wait until the top activity has left RESUMED too.
    await pollShell(
      this.ctx,
      'dumpsys power | grep mWakefulness=; dumpsys activity activities | grep -m1 " state="',
      (out) => parseWakefulness(out) !== 'Awake' && parseTopActivityState(out) !== 'RESUMED',
      timeout,
      (out) =>
        `lock(): the screen did not turn off within ${timeout}ms ` +
        `(screen: ${parseWakefulness(out) ?? 'unknown'}, top activity: ${parseTopActivityState(out) ?? 'unknown'})`,
      stack
    )
    this.ctx.emitSystem('lock', undefined, startedAt)
  }

  async unlock(stack: string, timeout: number): Promise<void> {
    const startedAt = Date.now()
    await this.ctx.tunnel.shell('input', 'keyevent', 'KEYCODE_WAKEUP')
    await this.ctx.tunnel.shell('wm', 'dismiss-keyguard')
    const until = Date.now() + timeout
    await pollShell(
      this.ctx,
      'dumpsys power | grep mWakefulness=',
      (out) => parseWakefulness(out) === 'Awake',
      timeout,
      `unlock(): the screen did not turn on within ${timeout}ms`,
      stack
    )
    // The screen is on well before the lock screen has gone and the app is back in front.
    await pollShell(
      this.ctx,
      'dumpsys activity activities | grep -E "mKeyguardShowing=|mKeyguardGoingAway="',
      (out) => parseKeyguardShowing(out) !== true,
      Math.max(0, until - Date.now()),
      `unlock(): the lock screen was still showing after ${timeout}ms - unlock() works only without a secure lock (PIN, pattern, password)`,
      stack
    )
    await this.ctx.restore.forget('screen lock')
    this.ctx.treeCache.invalidate()
    this.ctx.emitSystem('unlock', undefined, startedAt)
  }

  async setDarkMode(stack: string, dark: boolean, timeout: number): Promise<void> {
    const startedAt = Date.now()
    const current = parseNightMode(await this.ctx.tunnel.shell('cmd', 'uimode', 'night'))
    await this.ctx.restore.register({
      key: 'dark mode',
      undo: [{ shell: ['cmd', 'uimode', 'night', current === 'yes' || current === 'auto' ? current : 'no'] }],
    })
    await this.ctx.tunnel.shell('cmd', 'uimode', 'night', dark ? 'yes' : 'no')
    await awaitConfiguration(
      this.ctx,
      { night: dark },
      timeout,
      `setDarkMode(${dark}): the device did not switch within ${timeout}ms`,
      stack
    )
    this.ctx.treeCache.invalidate()
    this.ctx.emitSystem('setDarkMode', String(dark), startedAt)
  }

  async setFontScale(stack: string, scale: number, timeout: number): Promise<void> {
    const startedAt = Date.now()
    const current = settingValue(await this.ctx.tunnel.shell('settings', 'get', 'system', 'font_scale'))
    await this.ctx.restore.register({ key: 'font scale', undo: [restoreSetting('system', 'font_scale', current)] })
    await this.ctx.tunnel.shell('settings', 'put', 'system', 'font_scale', String(scale))
    await awaitConfiguration(
      this.ctx,
      { font_scale: scale },
      timeout,
      `setFontScale(${scale}): the device did not apply it within ${timeout}ms`,
      stack
    )
    this.ctx.treeCache.invalidate()
    this.ctx.emitSystem('setFontScale', String(scale), startedAt)
  }
}
