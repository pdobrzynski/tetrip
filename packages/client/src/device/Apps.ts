import { existsSync } from 'fs'
import path from 'path'
import { execAdb } from '../transport/adb.js'
import { isPermissionDialogPresent } from '../session/PermissionDialog.js'
import { isAnrDialogPresent } from '../session/AnrDialog.js'
import { describeFrontWindow, oldSdkWarningButton, playProtectPrompt } from '../session/SystemWarnings.js'
import { AppInfo, parseAppInfo } from '../platform/appInfo.js'
import { explainInstallFailure, parseInstallResult } from '../platform/install.js'
import { ExtraValue, extraArgs, parseResolvedActivity, permissionExists } from '../platform/launch.js'
import { parseWakefulness } from '../platform/system.js'
import { userError } from '../utils/userError.js'
import { DEFAULT_TIMEOUT, DeviceContext } from './context.js'
import type { ApiMocking } from './ApiMocking.js'

/** Default wait for a launched app to reach the foreground - a cold start on a slow emulator takes ~10 s. */
export const LAUNCH_TIMEOUT_MS = 20_000

/** How long simulateProcessDeath() waits for `am kill` to end the process. */
const PROCESS_KILL_WAIT_MS = 10_000

/** Upper bound (s) for the remove-task destroy timeout after a `pm clear` - the system fires it after ~1 s. */
const REMOVE_TASK_WAIT_S = 3

/** Default wait for an APK install - large apps on a slow emulator take a minute or more. */
export const INSTALL_TIMEOUT_MS = 120_000

/** Launching, stopping, resetting and installing the apps under test. */
export class Apps {
  /** The configured app under test, and packages started through launchApp / resetApp / launchActivity. */
  private readonly appPackages = new Set<string>()
  /**
   * Windows an app had when it was force-stopped. The tree can still show them
   * for a moment after the stop; the app is back only in a new window.
   */
  private readonly stoppedWindows = new Map<string, Set<number>>()

  constructor(
    private readonly ctx: DeviceContext,
    private readonly api: ApiMocking
  ) {
    // The app under test from tetrip.config (`app`) or TETRIP_APP.
    if (process.env.TETRIP_APP) this.appPackages.add(process.env.TETRIP_APP)
  }

  /** True for a package this session launched. */
  isLaunched(packageName: string): boolean {
    return this.appPackages.has(packageName)
  }

  /** A package this session launched, or one with nodes on screen right now. */
  isAppUnderTest(packageName: string): boolean {
    if (this.appPackages.has(packageName)) return true
    return this.ctx.treeCache.query({}).some((n) => n.package_name === packageName)
  }

  /** Marks `packageId` as an app under test and clears a crash/ANR recorded for the previous launch. */
  relaunching(packageId: string): void {
    this.appPackages.add(packageId)
    this.ctx.waiter.clearAppFailure()
  }

  async background(stack: string, timeout: number): Promise<void> {
    const startedAt = Date.now()
    await this.ctx.tunnel.shell('input', 'keyevent', 'KEYCODE_HOME')
    this.ctx.treeCache.invalidate()
    await this.ctx.waiter.waitUntil(
      (tree) => !tree.nodes.some((n) => this.appPackages.has(n.package_name ?? '')),
      timeout,
      'background() - waiting for the app to leave the screen',
      stack
    )
    this.ctx.emitSystem('background', undefined, startedAt)
  }

  async foreground(stack: string, packageId: string, timeout: number): Promise<void> {
    const startedAt = Date.now()
    const label = `foreground(${packageId})`
    this.appPackages.add(packageId)
    await this.startLauncherActivity(packageId, label, stack)
    await this.waitForForeground(packageId, timeout, label, stack)
    this.ctx.emitSystem('foreground', packageId, startedAt)
  }

  async simulateProcessDeath(stack: string, packageId: string, timeout: number): Promise<void> {
    const startedAt = Date.now()
    const label = `simulateProcessDeath(${packageId})`
    this.appPackages.add(packageId)
    await this.ctx.tunnel.shell('input', 'keyevent', 'KEYCODE_HOME')
    this.ctx.treeCache.invalidate()
    await this.ctx.waiter.waitUntil(
      (tree) => !tree.nodes.some((n) => n.package_name === packageId),
      DEFAULT_TIMEOUT,
      `${label} - waiting for the app to leave the screen`,
      stack
    )
    // `am kill` only kills a process Android considers safe to kill, which an app
    // just sent to the background becomes a moment later - so repeat it.
    const until = Date.now() + PROCESS_KILL_WAIT_MS
    for (;;) {
      await this.ctx.tunnel.shell('am', 'kill', packageId)
      if (!(await this.isProcessAlive(packageId))) break
      if (Date.now() >= until) {
        throw userError(
          `${label}: the system did not kill the app's process. \`am kill\` only kills background processes, ` +
            'and some vendor builds ignore it.',
          stack
        )
      }
      await new Promise((r) => setTimeout(r, 250))
    }
    await this.startLauncherActivity(packageId, label, stack)
    await this.waitForForeground(packageId, timeout, label, stack)
    this.ctx.emitSystem('simulateProcessDeath', packageId, startedAt)
  }

  async openDeepLink(stack: string, url: string, packageId: string | undefined, timeout: number): Promise<void> {
    const startedAt = Date.now()
    const label = `openDeepLink(${url})`
    if (packageId) this.relaunching(packageId)
    const out = await this.ctx.tunnel.shell(
      'am',
      'start',
      '-W',
      '-a',
      'android.intent.action.VIEW',
      '-d',
      url,
      ...(packageId ? [packageId] : [])
    )
    if (/^Error|Exception/m.test(out)) throw userError(`${label} failed: ${out.trim()}`, stack)
    if (packageId) await this.waitForForeground(packageId, timeout, label, stack)
    this.ctx.emitSystem('openDeepLink', url, startedAt)
  }

  async resetApp(
    stack: string,
    packageId: string,
    {
      clearData,
      permissions,
      launch,
      extras,
      timeout,
    }: {
      clearData: boolean
      permissions: string[]
      launch: boolean
      extras?: Record<string, ExtraValue>
      timeout: number
    }
  ): Promise<void> {
    this.relaunching(packageId)
    await this.forceStop(packageId)
    this.api.hold(false)
    if (clearData)
      await this.clearData(packageId).catch(async (err: unknown) => {
        if (!(await this.appInfo(packageId)))
          throw userError(`resetApp(${packageId}) failed: ${this.notInstalled(packageId)}`, stack)
        throw err
      })
    for (const permission of permissions) {
      if (!permissionExists(permission, this.ctx.info.sdkInt)) continue
      const out = await this.ctx.tunnel.shell('pm', 'grant', packageId, permission)
      if (out.trim()) throw userError(`resetApp(${packageId}): granting ${permission} failed: ${out.trim()}`, stack)
    }
    if (!launch) return
    await this.launchAfterStop(packageId, timeout, `resetApp(${packageId})`, stack, this.api.launchExtras(extras))
  }

  async launchApp(
    stack: string,
    packageId: string,
    { restart, extras, timeout }: { restart: boolean; extras?: Record<string, ExtraValue>; timeout: number }
  ): Promise<void> {
    this.relaunching(packageId)
    const label = `launchApp(${packageId})`
    const allExtras = this.api.launchExtras(extras)
    if (restart || extras !== undefined) {
      await this.forceStop(packageId)
      this.api.hold(false)
      await this.launchAfterStop(packageId, timeout, label, stack, allExtras)
      return
    }
    this.api.hold(false)
    // A launch that starts the process is a cold start: it needs the extras too.
    if (Object.keys(allExtras).length && !(await this.isProcessAlive(packageId))) {
      await this.launchAfterStop(packageId, timeout, label, stack, allExtras)
      return
    }
    const startedAt = Date.now()
    await this.startLauncherActivity(packageId, label, stack)
    await this.waitForForeground(packageId, timeout, label, stack)
    this.ctx.emitSystem('launch', packageId, startedAt)
  }

  async stopApp(packageId: string): Promise<void> {
    await this.forceStop(packageId)
    this.ctx.treeCache.invalidate()
  }

  async launchActivity(stack: string, component: string, timeout: number): Promise<void> {
    const packageId = component.split('/')[0]!
    this.relaunching(packageId)
    this.api.hold(false)
    const startedAt = Date.now()
    const out = await this.ctx.tunnel.shell('am', 'start', '-n', component)
    if (out.includes('Error')) throw userError(`launchActivity(${component}) failed: ${out.trim()}`, stack)
    await this.waitForForeground(packageId, timeout, `launchActivity(${component})`, stack)
    this.ctx.emitSystem('launch', component, startedAt)
  }

  async installApp(
    stack: string,
    packageId: string,
    apk: string | string[],
    { grantPermissions, timeout }: { grantPermissions: boolean; timeout: number }
  ): Promise<void> {
    const startedAt = Date.now()
    await this.uninstallApp(packageId)
    await this.install(packageId, apk, [...(grantPermissions ? ['-g'] : [])], timeout, 'installApp', stack)
    this.ctx.emitSystem('installApp', `${packageId} ← ${apkLabel(apk)}`, startedAt)
  }

  async updateApp(
    stack: string,
    packageId: string,
    apk: string | string[],
    { downgrade, grantPermissions, timeout }: { downgrade: boolean; grantPermissions: boolean; timeout: number }
  ): Promise<void> {
    const startedAt = Date.now()
    const flags = ['-r', ...(downgrade ? ['-d'] : []), ...(grantPermissions ? ['-g'] : [])]
    await this.install(packageId, apk, flags, timeout, 'updateApp', stack)
    this.ctx.emitSystem('updateApp', `${packageId} ← ${apkLabel(apk)}`, startedAt)
  }

  async uninstallApp(packageId: string): Promise<void> {
    const startedAt = Date.now()
    this.relaunching(packageId)
    if (!(await this.appInfo(packageId))) return
    await this.ctx.tunnel.shell('pm', 'uninstall', packageId)
    this.ctx.treeCache.invalidate()
    this.ctx.emitSystem('uninstallApp', packageId, startedAt)
  }

  async appInfo(packageId: string): Promise<AppInfo | null> {
    return parseAppInfo(packageId, await this.ctx.tunnel.shell('dumpsys', 'package', packageId))
  }

  async forceStop(packageId: string): Promise<void> {
    const windows = this.ctx.treeCache
      .query({})
      .filter((n) => n.package_name === packageId && n.window_id != null)
      .map((n) => n.window_id!)
    this.stoppedWindows.set(packageId, new Set(windows))
    await this.ctx.tunnel.shell('am', 'force-stop', packageId)
  }

  private async install(
    packageId: string,
    apk: string | string[],
    flags: string[],
    timeout: number,
    method: string,
    stack: string
  ): Promise<void> {
    const apks = Array.isArray(apk) ? apk : [apk]
    const label = `${method}(${packageId}, ${apkLabel(apk)})`
    const missing = apks.filter((f) => !existsSync(f))
    if (missing.length) throw userError(`${label}: ${missing.join(', ')} does not exist`, stack)
    // Installing kills the app's process; that is not a crash.
    this.relaunching(packageId)
    const serial = this.ctx.tunnel.serial
    const args = [
      ...(serial ? ['-s', serial] : []),
      apks.length > 1 ? 'install-multiple' : 'install',
      ...flags,
      ...apks.map((f) => path.resolve(f)),
    ]
    const installing = new AbortController()
    let output = ''
    let prompt: string | undefined
    try {
      const done = await Promise.race([
        execAdb(args, { timeout, signal: installing.signal }),
        this.playProtectPrompt(installing.signal),
      ])
      if (typeof done === 'string') prompt = done
      else output = `${done.stdout}\n${done.stderr}`
    } catch (err) {
      const e = err as { stdout?: string; stderr?: string; killed?: boolean; message: string }
      if (e.killed) throw userError(`${label}: timed out after ${timeout}ms`, stack)
      output = `${e.stdout ?? ''}\n${e.stderr ?? ''}\n${e.message}`
    } finally {
      installing.abort()
    }
    if (prompt !== undefined)
      throw userError(
        `${label}: Google Play Protect holds the install until its prompt on the device is answered: ${prompt}\n` +
          '  Answer it on the device, or stop these prompts for installs over adb: turn off "Verify apps over USB"\n' +
          '  in Developer options (adb shell settings put global verifier_verify_adb_installs 0).',
        stack
      )
    const result = parseInstallResult(output)
    if (!result.ok) {
      const why = explainInstallFailure(result.code)
      throw userError(
        `${label} failed: ${result.code}${result.detail ? ` (${result.detail})` : ''}${why ? `\n  ${why}` : ''}`,
        stack
      )
    }
    this.ctx.treeCache.invalidate()
    this.ctx.waiter.clearAppFailure()
    if (!(await this.appInfo(packageId))) {
      throw userError(`${label}: the install succeeded but ${packageId} is not installed - is it the right APK?`, stack)
    }
  }

  /** Resolves with the texts of a Google Play Protect prompt once one shows; stops looking when `signal` aborts. */
  private playProtectPrompt(signal: AbortSignal): Promise<string> {
    return new Promise((resolve) => {
      const look = async () => {
        while (!signal.aborted) {
          const prompt = playProtectPrompt((await this.ctx.treeCache.get()).nodes)
          if (prompt) return resolve(prompt)
          await this.ctx.waiter.nextChange(1_000)
        }
      }
      look().catch(() => {})
    })
  }

  private async startLauncherActivity(packageId: string, label: string, stack: string): Promise<void> {
    // monkey exits with an error when nothing launches; its output still says why
    const out = await this.ctx.tunnel
      .shell('monkey', '-p', packageId, '-c', 'android.intent.category.LAUNCHER', '1')
      .catch((err: { stdout?: string; message: string }) => err.stdout || err.message)
    if (!out.includes('Events injected: 1'))
      throw userError(`${label} failed: ${await this.whyNotLaunched(packageId, out)}`, stack)
  }

  private notInstalled(packageId: string): string {
    return `${packageId} is not installed on ${this.ctx.info.serial}. Install it first, with adb install or device.installApp().`
  }

  /** Why the launcher activity of `packageId` did not start, in words - not the launcher tool's output. */
  private async whyNotLaunched(packageId: string, output: string): Promise<string> {
    if (!(await this.appInfo(packageId))) return this.notInstalled(packageId)
    if (/No activities found/i.test(output))
      return `${packageId} has no launcher activity. Start one of its activities with device.launchActivity().`
    return output.trim()
  }

  /** Starts the launcher activity with `am start`, which - unlike `monkey` - can pass intent extras. */
  private async startWithExtras(
    packageId: string,
    extras: Record<string, ExtraValue>,
    label: string,
    stack: string
  ): Promise<void> {
    const resolved = await this.ctx.tunnel.shell(
      'cmd',
      'package',
      'resolve-activity',
      '--brief',
      '-a',
      'android.intent.action.MAIN',
      '-c',
      'android.intent.category.LAUNCHER',
      packageId
    )
    const component = parseResolvedActivity(resolved)
    if (!component)
      throw userError(`${label} failed: ${await this.whyNotLaunched(packageId, 'No activities found')}`, stack)
    const out = await this.ctx.tunnel.shell('am', 'start', '-n', component, ...extraArgs(extras))
    if (/^Error|Exception/m.test(out)) throw userError(`${label} failed: ${out.trim()}`, stack)
  }

  /** Starts the app's launcher activity - with `extras`, through `am start` - and waits for it on screen. */
  private async launchAfterStop(
    packageId: string,
    timeout: number,
    label: string,
    stack: string,
    extras: Record<string, ExtraValue> = {}
  ): Promise<void> {
    const startedAt = Date.now()
    if (Object.keys(extras).length) await this.startWithExtras(packageId, extras, label, stack)
    else await this.startLauncherActivity(packageId, label, stack)
    await this.waitForForeground(packageId, timeout, label, stack)
    this.ctx.emitSystem('launch', packageId, startedAt)
  }

  /**
   * What to add to a launch timeout: a screen that is off (the app starts behind
   * the lock screen, invisible), an "isn't responding" dialog over it, or else
   * the window that is in front instead. The focus is read from `dumpsys window
   * displays`: the full dump starts with the windows of the last ANR, long gone.
   */
  private async launchTimeoutHint(): Promise<string> {
    const out = await this.ctx.tunnel
      .shellScript('dumpsys power | grep mWakefulness=; dumpsys window displays | grep -m1 mCurrentFocus=; true')
      .catch(() => '')
    const state = parseWakefulness(out)
    if (state && state !== 'Awake') {
      return (
        `\n\n  The device's screen is off (${state}), so the app started behind the lock screen.` +
        `\n  Wake it first (device.unlock()), or keep it on while charging: adb shell svc power stayon true`
      )
    }
    if (isAnrDialogPresent({ nodes: this.ctx.treeCache.query({}) })) {
      return (
        `\n\n  An "isn't responding" dialog covers the screen, and Android hides the windows behind it.` +
        `\n  Dismiss such dialogs as they appear:  device.on('anr', (dialog) => dialog.close())`
      )
    }
    const front = describeFrontWindow(this.ctx.treeCache.query({}))
    const focus = /mCurrentFocus=(.*)/.exec(out)?.[1]?.trim()
    const lines = [front && `In front instead: ${front}`, focus && focus !== 'null' && `Focused window: ${focus}`]
    return lines
      .filter(Boolean)
      .map((l) => `\n\n  ${l}`)
      .join('')
  }

  /**
   * `pm clear`. On Android 14+ clearing an app that still has a task removes the
   * task at once but kills its process only when the removal's destroy timeout
   * fires, ~1 s later - and that kill takes a process launched in between with
   * it. So the clear returns once the system logs that timeout.
   */
  private async clearData(packageId: string): Promise<void> {
    const { tunnel, info } = this.ctx
    const hasTask = info.sdkInt >= 34 && (await tunnel.shell('am', 'stack', 'list')).includes(`${packageId}/`)
    if (!hasTask) {
      await tunnel.shell('pm', 'clear', packageId)
      return
    }
    const removed = `Destroy timeout of remove-task.*A=[0-9]+:${packageId.replace(/\./g, '\\.')}}`
    await tunnel.shellScript(
      `t="$(date '+%m-%d %H:%M:%S.%3N')"; pm clear ${packageId} >/dev/null; ` +
        `timeout ${REMOVE_TASK_WAIT_S} logcat -T "$t" -m 1 -s ActivityTaskManager:I -e '${removed}' >/dev/null; true`
    )
  }

  /** True while `packageId` has a running process. `pidof` exits 1 when it has none - the usual case after a stop. */
  private async isProcessAlive(packageId: string): Promise<boolean> {
    try {
      return (await this.ctx.tunnel.shell('pidof', packageId)).trim() !== ''
    } catch (err) {
      if ((err as { code?: unknown }).code === 1) return false
      throw err
    }
  }

  /**
   * Waits until the app owns the foreground window - or a permission dialog,
   * which apps commonly show at launch. Until then the tree still shows whatever
   * was on screen before (launcher, previous app), so a non-empty tree is not
   * enough. Android's "built for an older version of Android" warning is closed
   * on the way: it is not part of the app.
   */
  private async waitForForeground(packageId: string, timeout: number, label: string, stack: string): Promise<void> {
    const { treeCache, waiter, grpc } = this.ctx
    treeCache.invalidate()
    const stale = this.stoppedWindows.get(packageId)
    const deadline = Date.now() + timeout
    const waitLabel = `${label} - waiting for the app to reach the foreground`
    try {
      for (;;) {
        await waiter.waitUntil(
          (tree) =>
            tree.nodes.some((n) => n.package_name === packageId && !stale?.has(n.window_id ?? -1)) ||
            isPermissionDialogPresent(tree) ||
            oldSdkWarningButton(tree.nodes) !== null,
          Math.max(0, deadline - Date.now()),
          waitLabel,
          stack
        )
        const ok = oldSdkWarningButton(treeCache.query({}))
        if (!ok) break
        const startedAt = Date.now()
        await grpc.tap({ x: (ok.bounds.left + ok.bounds.right) / 2, y: (ok.bounds.top + ok.bounds.bottom) / 2 })
        await waiter.waitUntil(
          (tree) => oldSdkWarningButton(tree.nodes) === null,
          Math.max(0, deadline - Date.now()),
          waitLabel,
          stack
        )
        this.ctx.emitSystem('dismissDialog', '"built for an older version of Android"', startedAt)
      }
      this.stoppedWindows.delete(packageId)
    } catch (err) {
      if (!(err instanceof Error) || !err.message.startsWith('Timed out after')) throw err
      throw userError(`Timed out after ${timeout}ms\n\n  ${waitLabel}${await this.launchTimeoutHint()}`, stack)
    }
  }
}

/** The APK file name(s), for messages and the trace. */
function apkLabel(apk: string | string[]): string {
  return (Array.isArray(apk) ? apk : [apk]).map((f) => path.basename(f)).join(' + ')
}
