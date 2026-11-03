import { parseResolvedActivity, permissionExists, permissionMinSdk } from '../platform/launch.js'
import { parseAppLocales } from '../platform/system.js'
import { unsupported } from '../platform/UnsupportedError.js'
import { userError } from '../utils/userError.js'
import type { DeviceContext } from './context.js'

/** Runtime permissions, and the language the system permission dialogs show in. */
export class Permissions {
  /** The permission controller app and the languages it had before this session switched it to English. */
  private permissionLocale: { packageName: string; previous: string } | null = null

  constructor(private readonly ctx: DeviceContext) {}

  async grant(stack: string, packageId: string, permission: string): Promise<void> {
    if (!permissionExists(permission, this.ctx.info.sdkInt)) return
    const out = await this.ctx.tunnel.shell('pm', 'grant', packageId, permission)
    if (out.trim()) throw userError(`grantPermission(${packageId}, ${permission}) failed: ${out.trim()}`, stack)
  }

  async revoke(stack: string, packageId: string, permission: string): Promise<void> {
    const { sdkInt } = this.ctx.info
    if (!permissionExists(permission, sdkInt)) {
      const minSdk = permissionMinSdk(permission)
      throw unsupported(
        `revokePermission(${packageId}, ${permission}): the permission was added in API ${minSdk}; ` +
          `on API ${sdkInt} what it guards is always allowed, so it cannot be revoked.\n` +
          `  Skip this test there:  if (device.info.sdkInt < ${minSdk}) skip()`,
        stack
      )
    }
    const out = await this.ctx.tunnel.shell('pm', 'revoke', packageId, permission)
    if (out.trim()) throw userError(`revokePermission(${packageId}, ${permission}) failed: ${out.trim()}`, stack)
  }

  /**
   * Shows the system permission dialogs in English for this session (Android 13+,
   * per-app language of the permission controller), so `PermissionDialog` finds
   * its buttons by their English labels and dialogs read the same on every
   * device. Put back by restoreDialogLanguage().
   */
  async dialogsInEnglish(): Promise<void> {
    const { tunnel, info } = this.ctx
    if (info.sdkInt < 33) return
    const pkg = parseResolvedActivity(
      await tunnel
        .shell('cmd', 'package', 'resolve-activity', '--brief', '-a', 'android.content.pm.action.REQUEST_PERMISSIONS')
        .catch(() => '')
    )?.split('/')[0]
    if (!pkg) return
    const previous = parseAppLocales(await tunnel.shell('cmd', 'locale', 'get-app-locales', pkg).catch(() => ''))
    if (previous === null || previous.startsWith('en')) return
    await tunnel.shell('cmd', 'locale', 'set-app-locales', pkg, '--locales', 'en-US')
    this.permissionLocale = { packageName: pkg, previous }
  }

  async restoreDialogLanguage(): Promise<void> {
    if (!this.permissionLocale) return
    const { packageName, previous } = this.permissionLocale
    await this.ctx.tunnel.shell('cmd', 'locale', 'set-app-locales', packageName, '--locales', previous).catch(() => {})
  }
}
