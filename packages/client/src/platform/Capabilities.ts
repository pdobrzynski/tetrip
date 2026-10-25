import { existsSync } from 'fs'
import type { DeviceInfo } from './DeviceInfo.js'
import { describeDevice } from './DeviceInfo.js'

/**
 * Features that depend on the device or the machine, checked with
 * `device.supports()`:
 *
 * - `'emulator.console'` - calls, SMS and other emulator controls (`simulateIncomingCall()`, …)
 * - `'network.offline'`  - `goOffline()`; not over adb Wi-Fi, which would cut the session
 * - `'network.throttle'` - `setNetworkProfile()` shaping real internet traffic (emulator only)
 * - `'push.fcm'`         - `sendPush()`: Play services on the device and a service account configured
 */
export type Feature = 'emulator.console' | 'network.offline' | 'network.throttle' | 'push.fcm'

export const FEATURES: readonly Feature[] = ['emulator.console', 'network.offline', 'network.throttle', 'push.fcm']

/** Environment variable with the path to the Firebase service account key used by `sendPush()`. */
export const FCM_SERVICE_ACCOUNT_ENV = 'MOBLIGHT_FCM_SERVICE_ACCOUNT'

function fcmServiceAccount(): string | undefined {
  const file = process.env[FCM_SERVICE_ACCOUNT_ENV]
  return file && existsSync(file) ? file : undefined
}

/** Why `feature` is unavailable on this device, or null when it is available. */
export function unavailableReason(feature: Feature, info: DeviceInfo): string | null {
  switch (feature) {
    case 'emulator.console':
    case 'network.throttle':
      if (info.kind === 'emulator') return null
      if (info.kind === 'virtual') {
        return `${describeDevice(info)} whose emulator console is not reachable from this machine (only local emulators with an emulator-<port> serial have one)`
      }
      return `${describeDevice(info)}`
    case 'network.offline':
      return info.transport === 'usb'
        ? null
        : `${info.serial} is connected over the network (adb over Wi-Fi); going offline would cut the test session. Connect it by USB`
    case 'push.fcm': {
      const missing: string[] = []
      if (!info.hasPlayServices)
        missing.push(
          `${info.serial} has no Google Play services (use an emulator image with Google APIs or Play Store)`
        )
      if (!fcmServiceAccount()) {
        const value = process.env[FCM_SERVICE_ACCOUNT_ENV]
        missing.push(
          value
            ? `${FCM_SERVICE_ACCOUNT_ENV} points to ${value}, which does not exist`
            : `${FCM_SERVICE_ACCOUNT_ENV} is not set (path to the Firebase service account key)`
        )
      }
      return missing.length ? missing.join('; ') : null
    }
  }
}
