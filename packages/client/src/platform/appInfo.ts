export interface AppInfo {
  packageName: string
  versionCode: number
  versionName: string
  /** Built as debuggable - `run-as` works, downgrades are allowed. */
  debuggable: boolean
  /** Package that installed the app: `com.android.vending` for Play, null for adb / sideloaded installs. */
  installer: string | null
  /** As printed by the device, e.g. `2026-10-18 11:27:41`. */
  lastUpdateTime: string
}

/** Reads an app's version and build flags from `dumpsys package <pkg>`, or null when it is not installed. */
export function parseAppInfo(packageName: string, dumpsys: string): AppInfo | null {
  const start = dumpsys.indexOf(`Package [${packageName}]`)
  if (start < 0) return null
  // The package's own section ends where the next top-level block (or package) begins.
  const rest = dumpsys.slice(start)
  const next = rest.slice(1).search(/\n {0,2}\S/)
  const section = next < 0 ? rest : rest.slice(0, next + 1)

  const field = (re: RegExp) => re.exec(section)?.[1]
  const installer = field(/installerPackageName=(\S+)/)
  return {
    packageName,
    versionCode: parseInt(field(/versionCode=(\d+)/) ?? '0', 10),
    versionName: field(/versionName=([^\r\n]*)/)?.trim() ?? '',
    debuggable: /flags=\[[^\]]*\bDEBUGGABLE\b/.test(section),
    installer: installer && installer !== 'null' ? installer : null,
    lastUpdateTime: field(/lastUpdateTime=([^\r\n]*)/)?.trim() ?? '',
  }
}
