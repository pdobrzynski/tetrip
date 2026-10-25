import { EmulatorConsole, consolePortOf } from '../transport/EmulatorConsole.js'

/**
 * - `'emulator'` - the Android Emulator, with its control console reachable from
 *   this machine (`simulateIncomingCall()`, `setNetworkProfile()` work).
 * - `'virtual'`  - a virtual device without a reachable console: an emulator
 *   behind `adb connect`, a cloud device farm, Genymotion.
 * - `'physical'` - a real device.
 */
export type DeviceKind = 'emulator' | 'virtual' | 'physical'

export interface DeviceInfo {
  serial: string
  kind: DeviceKind
  /** `'tcp'` for adb over the network (`adb connect`, wireless debugging) - going offline would cut the session. */
  transport: 'usb' | 'tcp'
  sdkInt: number
  manufacturer: string
  model: string
  /** Google Play services is installed (needed for FCM push). */
  hasPlayServices: boolean
}

/** Parses `getprop` output (`[key]: [value]` lines). */
export function parseGetprop(output: string): Record<string, string> {
  const props: Record<string, string> = {}
  for (const m of output.matchAll(/^\[([^\]]+)\]: \[([^\]]*)\]/gm)) props[m[1]!] = m[2]!
  return props
}

/** True for the Android Emulator and other qemu-based or VM devices - the same properties Android itself checks. */
export function isVirtual(props: Record<string, string>): boolean {
  return (
    props['ro.boot.qemu'] === '1' ||
    props['ro.kernel.qemu'] === '1' ||
    props['ro.hardware'] === 'ranchu' ||
    props['ro.hardware'] === 'goldfish' ||
    props['ro.product.manufacturer'] === 'Genymotion'
  )
}

export function classifyDevice(props: Record<string, string>, serial: string, consoleReachable: boolean): DeviceKind {
  if (!isVirtual(props)) return 'physical'
  return consolePortOf(serial) !== null && consoleReachable ? 'emulator' : 'virtual'
}

/** adb over the network: `host:port` serials and wireless-debugging mDNS serials. */
export function transportOf(serial: string): 'usb' | 'tcp' {
  if (consolePortOf(serial) !== null) return 'usb'
  return /:\d+$/.test(serial) || serial.includes('._adb-tls-connect.') ? 'tcp' : 'usb'
}

const GMS_MARKER = '__moblight_gms__'

/**
 * Reads what moblight needs to know about the device in one shell call.
 * `shell` runs a script on the device; `serial` is the adb serial.
 */
export async function detectDeviceInfo(
  serial: string,
  shell: (script: string) => Promise<string>
): Promise<DeviceInfo> {
  // `pm path` exits 1 without Play services, and adb passes the exit code on - `true` keeps the script from failing.
  const out = await shell(`getprop; echo ${GMS_MARKER}; pm path com.google.android.gms 2>/dev/null; true`)
  const [propsPart = '', gmsPart = ''] = out.split(GMS_MARKER)
  const props = parseGetprop(propsPart)
  const port = consolePortOf(serial)
  const consoleReachable = port !== null && isVirtual(props) ? await EmulatorConsole.reachable(port) : false
  return {
    serial,
    kind: classifyDevice(props, serial, consoleReachable),
    transport: transportOf(serial),
    sdkInt: parseInt(props['ro.build.version.sdk'] ?? '0', 10),
    manufacturer: props['ro.product.manufacturer'] ?? '',
    model: props['ro.product.model'] ?? '',
    hasPlayServices: gmsPart.includes('package:'),
  }
}

/** `emulator-5554 (Google sdk_gphone64_x86_64, API 34)` - for error messages. */
export function describeDevice(info: DeviceInfo): string {
  const what =
    info.kind === 'physical' ? 'a physical device' : info.kind === 'virtual' ? 'a virtual device' : 'an emulator'
  return `${info.serial} is ${what} (${[info.manufacturer, info.model].filter(Boolean).join(' ')}, API ${info.sdkInt})`
}
