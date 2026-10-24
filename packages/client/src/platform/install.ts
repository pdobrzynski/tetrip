/** `adb install` output: `Success`, or the `Failure [INSTALL_FAILED_…: details]` code. */
export function parseInstallResult(output: string): { ok: true } | { ok: false; code: string; detail: string } {
  if (/^Success\s*$/m.test(output)) return { ok: true }
  const m = /Failure \[([A-Z_0-9]+)(?::\s*([^\]]*))?\]/.exec(output) ?? /\b(INSTALL_[A-Z_]+)\b:?\s*(.*)/.exec(output)
  if (m) return { ok: false, code: m[1]!, detail: (m[2] ?? '').trim() }
  return { ok: false, code: 'UNKNOWN', detail: output.trim().split(/\r?\n/).slice(-3).join(' ') }
}

const EXPLANATIONS: Record<string, string> = {
  INSTALL_FAILED_UPDATE_INCOMPATIBLE:
    'the APK is signed with a different key than the installed app. Uninstall first (installApp() does), or sign both builds with the same key; an app from Google Play can only be updated by a build signed with the Play key',
  INSTALL_FAILED_VERSION_DOWNGRADE:
    'the APK has a lower versionCode than the installed app. Pass { downgrade: true } (debuggable builds only)',
  INSTALL_FAILED_INSUFFICIENT_STORAGE: 'the device is out of storage',
  INSTALL_FAILED_OLDER_SDK: "the APK's minSdk is higher than the device's API level",
  INSTALL_FAILED_NO_MATCHING_ABIS:
    "the APK's native code does not support the device's CPU (e.g. an arm64-only build on an x86_64 emulator)",
  INSTALL_FAILED_TEST_ONLY: 'the APK is marked testOnly (built by Android Studio Run); build it with Gradle instead',
  INSTALL_PARSE_FAILED_NO_CERTIFICATES: 'the APK is not signed',
  INSTALL_FAILED_INVALID_APK:
    'the file is not a valid APK, or split APKs were installed separately - pass all splits as an array',
  INSTALL_FAILED_MISSING_SPLIT: 'the app needs split APKs - pass the base and all splits as an array',
}

/** A readable explanation of an install failure code, or null for codes without one. */
export function explainInstallFailure(code: string): string | null {
  return EXPLANATIONS[code] ?? null
}
