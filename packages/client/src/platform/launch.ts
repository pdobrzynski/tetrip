/** Values accepted as intent extras. `null` leaves the extra out. */
export type ExtraValue = string | number | boolean | null

/** `am start` flags for `extras`: strings `--es`, booleans `--ez`, integers `--ei`, other numbers `--ef`. */
export function extraArgs(extras: Record<string, ExtraValue>): string[] {
  const args: string[] = []
  for (const [key, value] of Object.entries(extras)) {
    if (value === null) continue
    if (typeof value === 'boolean') args.push('--ez', key, String(value))
    else if (typeof value === 'number') args.push(Number.isInteger(value) ? '--ei' : '--ef', key, String(value))
    else args.push('--es', key, value)
  }
  return args
}

/**
 * The launcher activity from `cmd package resolve-activity --brief` output
 * (`com.example/.MainActivity` on the last line), or null when none resolved.
 */
export function parseResolvedActivity(output: string): string | null {
  const lines = output
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  const last = lines[lines.length - 1]
  return last && /^[\w.]+\/[\w.$]+$/.test(last) ? last : null
}

/**
 * Runtime permissions and the API level that introduced them. Below that level
 * the permission does not exist, and what it guards is allowed by default
 * (e.g. notifications before Android 13), so granting it is a no-op.
 */
const PERMISSION_MIN_SDK: Record<string, number> = {
  'android.permission.ACCESS_BACKGROUND_LOCATION': 29,
  'android.permission.ACCESS_MEDIA_LOCATION': 29,
  'android.permission.ACTIVITY_RECOGNITION': 29,
  'android.permission.BLUETOOTH_ADVERTISE': 31,
  'android.permission.BLUETOOTH_CONNECT': 31,
  'android.permission.BLUETOOTH_SCAN': 31,
  'android.permission.UWB_RANGING': 31,
  'android.permission.BODY_SENSORS_BACKGROUND': 33,
  'android.permission.NEARBY_WIFI_DEVICES': 33,
  'android.permission.POST_NOTIFICATIONS': 33,
  'android.permission.READ_MEDIA_AUDIO': 33,
  'android.permission.READ_MEDIA_IMAGES': 33,
  'android.permission.READ_MEDIA_VIDEO': 33,
  'android.permission.READ_MEDIA_VISUAL_USER_SELECTED': 34,
}

/** True when `permission` exists as a runtime permission on API level `sdkInt`. */
export function permissionExists(permission: string, sdkInt: number): boolean {
  const min = PERMISSION_MIN_SDK[permission]
  return min === undefined || sdkInt >= min
}

/** The API level that introduced `permission`, if it is a newer runtime permission. */
export function permissionMinSdk(permission: string): number | undefined {
  return PERMISSION_MIN_SDK[permission]
}
