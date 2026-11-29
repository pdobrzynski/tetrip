import { describe, it, expect } from 'vitest'
import { classifyDevice, detectDeviceInfo, parseGetprop, transportOf, describeDevice } from '../platform/DeviceInfo.js'
import type { DeviceInfo } from '../platform/DeviceInfo.js'
import { unavailableReason, FCM_SERVICE_ACCOUNT_ENV } from '../platform/Capabilities.js'
import { extraArgs, parseResolvedActivity, permissionExists } from '../platform/launch.js'
import { parseAppInfo } from '../platform/appInfo.js'
import { consolePortOf, takeReply } from '../transport/EmulatorConsole.js'
import {
  parseAppLocales,
  parseCallState,
  parseListening,
  parseNightMode,
  parseTopActivityState,
  parseWakefulness,
  parseKeyguardShowing,
  settingValue,
} from '../platform/system.js'

const EMULATOR_PROPS = parseGetprop(
  '[ro.boot.qemu]: [1]\n[ro.hardware]: [ranchu]\n[ro.build.version.sdk]: [34]\n[ro.product.model]: [sdk_gphone64_x86_64]\n'
)
const PHONE_PROPS = parseGetprop('[ro.hardware]: [qcom]\n[ro.product.manufacturer]: [samsung]\n')

const info = (over: Partial<DeviceInfo> = {}): DeviceInfo => ({
  serial: 'emulator-5554',
  kind: 'emulator',
  transport: 'usb',
  sdkInt: 34,
  manufacturer: 'Google',
  model: 'sdk_gphone64_x86_64',
  hasPlayServices: true,
  ...over,
})

describe('device detection', () => {
  it('detects a device without Play services (the script must not fail when pm path finds nothing)', async () => {
    // adb returns the script's exit code, so its last command has to succeed.
    const shell = async (script: string) => {
      if (!/;\s*true\s*$/.test(script)) throw new Error('exit code 1')
      return '[ro.build.version.sdk]: [28]\n__tetrip_gms__\n'
    }
    const info = await detectDeviceInfo('R58M123ABC', shell)
    expect(info).toMatchObject({ sdkInt: 28, hasPlayServices: false, kind: 'physical' })
  })

  it('parses getprop output', () => {
    expect(EMULATOR_PROPS['ro.boot.qemu']).toBe('1')
    expect(EMULATOR_PROPS['ro.build.version.sdk']).toBe('34')
  })

  it('is an emulator only with qemu properties, an emulator-<port> serial and a reachable console', () => {
    expect(classifyDevice(EMULATOR_PROPS, 'emulator-5554', true)).toBe('emulator')
    expect(classifyDevice(EMULATOR_PROPS, 'emulator-5554', false)).toBe('virtual')
    expect(classifyDevice(EMULATOR_PROPS, '10.0.2.2:5555', true)).toBe('virtual')
    expect(classifyDevice(parseGetprop('[ro.kernel.qemu]: [1]\n'), 'emulator-5556', true)).toBe('emulator')
    expect(
      classifyDevice(parseGetprop('[ro.product.manufacturer]: [Genymotion]\n'), '192.168.56.101:5555', false)
    ).toBe('virtual')
    expect(classifyDevice(PHONE_PROPS, 'R58M123ABC', false)).toBe('physical')
  })

  it('treats network serials as tcp transport', () => {
    expect(transportOf('emulator-5554')).toBe('usb')
    expect(transportOf('R58M123ABC')).toBe('usb')
    expect(transportOf('192.168.0.5:5555')).toBe('tcp')
    expect(transportOf('adb-R58M123ABC-xyz._adb-tls-connect._tcp')).toBe('tcp')
  })

  it('describes the device for error messages', () => {
    expect(describeDevice(info({ serial: 'R58M', kind: 'physical', manufacturer: 'samsung', model: 'SM-G991B' }))).toBe(
      'R58M is a physical device (samsung SM-G991B, API 34)'
    )
  })
})

describe('capabilities', () => {
  it('limits emulator features to emulators with a console', () => {
    expect(unavailableReason('emulator.console', info())).toBeNull()
    expect(unavailableReason('emulator.console', info({ kind: 'physical', serial: 'R58M' }))).toContain(
      'R58M is a physical device'
    )
    expect(unavailableReason('network.throttle', info({ kind: 'virtual' }))).toContain('console is not reachable')
  })

  it('refuses going offline over adb Wi-Fi', () => {
    expect(unavailableReason('network.offline', info())).toBeNull()
    expect(unavailableReason('network.offline', info({ transport: 'tcp', serial: '192.168.0.5:5555' }))).toContain(
      'adb over Wi-Fi'
    )
  })

  it('names everything FCM is missing', () => {
    const saved = process.env[FCM_SERVICE_ACCOUNT_ENV]
    delete process.env[FCM_SERVICE_ACCOUNT_ENV]
    try {
      const reason = unavailableReason('push.fcm', info({ hasPlayServices: false }))
      expect(reason).toContain('no Google Play services')
      expect(reason).toContain(`${FCM_SERVICE_ACCOUNT_ENV} is not set`)
      process.env[FCM_SERVICE_ACCOUNT_ENV] = '/no/such/key.json'
      expect(unavailableReason('push.fcm', info())).toContain('does not exist')
    } finally {
      if (saved === undefined) delete process.env[FCM_SERVICE_ACCOUNT_ENV]
      else process.env[FCM_SERVICE_ACCOUNT_ENV] = saved
    }
  })
})

describe('launch helpers', () => {
  it('maps extras to am start flags', () => {
    expect(extraArgs({ baseUrl: 'http://localhost:8765', debug: true, retries: 3, scale: 1.5, gone: null })).toEqual([
      '--es',
      'baseUrl',
      'http://localhost:8765',
      '--ez',
      'debug',
      'true',
      '--ei',
      'retries',
      '3',
      '--ef',
      'scale',
      '1.5',
    ])
  })

  it('reads the launcher activity from resolve-activity output', () => {
    const out =
      'priority=0 preferredOrder=0 match=0x108000 specificIndex=-1 isDefault=false\ncom.tetrip.testapp/.MainActivity\n'
    expect(parseResolvedActivity(out)).toBe('com.tetrip.testapp/.MainActivity')
    expect(parseResolvedActivity('No activity found\n')).toBeNull()
  })

  it('knows which runtime permissions exist on an API level', () => {
    expect(permissionExists('android.permission.POST_NOTIFICATIONS', 33)).toBe(true)
    expect(permissionExists('android.permission.POST_NOTIFICATIONS', 30)).toBe(false)
    expect(permissionExists('android.permission.CAMERA', 28)).toBe(true)
  })
})

describe('app info', () => {
  const dumpsys = [
    'Activity Resolver Table:',
    '  Non-Data Actions:',
    '      android.intent.action.MAIN:',
    '        27e86cc com.tetrip.testapp/.MainActivity filter 1',
    'Packages:',
    '  Package [com.tetrip.testapp] (8be8e8):',
    '    versionCode=2 minSdk=28 targetSdk=34',
    '    versionName=2.0',
    '    flags=[ DEBUGGABLE HAS_CODE ALLOW_CLEAR_USER_DATA ]',
    '    lastUpdateTime=2026-10-18 11:27:41',
    '    installerPackageName=null',
    '  Package [com.other.app] (123):',
    '    versionCode=7 minSdk=21 targetSdk=33',
    '    installerPackageName=com.android.vending',
    '',
  ].join('\n')

  it('reads version, flags and installer from the package section only', () => {
    expect(parseAppInfo('com.tetrip.testapp', dumpsys)).toEqual({
      packageName: 'com.tetrip.testapp',
      versionCode: 2,
      versionName: '2.0',
      debuggable: true,
      installer: null,
      lastUpdateTime: '2026-10-18 11:27:41',
    })
    expect(parseAppInfo('com.other.app', dumpsys)).toMatchObject({ versionCode: 7, installer: 'com.android.vending' })
  })

  it('returns null for an app that is not installed', () => {
    expect(parseAppInfo('com.missing', dumpsys)).toBeNull()
  })
})

describe('emulator console replies', () => {
  it('maps serials to console ports', () => {
    expect(consolePortOf('emulator-5554')).toBe(5554)
    expect(consolePortOf('R58M123')).toBeNull()
  })

  it('splits OK and KO replies', () => {
    expect(takeReply('Android Console: type help\r\nOK\r\n')).toEqual({
      reply: { ok: true, body: 'Android Console: type help' },
      rest: '',
    })
    expect(takeReply('KO: unknown command\r\nOK\r\n').reply).toEqual({ ok: false, body: 'unknown command' })
    expect(takeReply('partial line').reply).toBeNull()
  })
})

describe('device state parsers', () => {
  it("reads an app's own languages from cmd locale", () => {
    expect(parseAppLocales('Locales for com.google.android.permissioncontroller for user 0 are []')).toBe('')
    expect(parseAppLocales('Locales for x for user 0 are [en-US]')).toBe('en-US')
    expect(parseAppLocales('Locales for x for user 0 are [pl-PL, en-US]')).toBe('pl-PL,en-US')
    expect(parseAppLocales('Unknown command: locale')).toBeNull()
  })

  it('reads night mode, wakefulness and call state', () => {
    expect(parseNightMode('Night mode: yes')).toBe('yes')
    expect(parseWakefulness('  mWakefulness=Dozing\n')).toBe('Dozing')
    expect(parseCallState('    mCallState=1\n')).toBe(1)
  })

  it('reads whether the lock screen is up', () => {
    expect(parseKeyguardShowing('mKeyguardShowing=true\nmKeyguardGoingAway=false')).toBe(true)
    expect(parseKeyguardShowing('mKeyguardShowing=false\nmKeyguardGoingAway=true')).toBe(true)
    expect(parseKeyguardShowing('mKeyguardShowing=false\nmKeyguardGoingAway=false')).toBe(false)
    expect(parseKeyguardShowing('')).toBeNull()
  })

  it('reads the top activity state', () => {
    expect(parseTopActivityState('mWakefulness=Asleep\n      state=STOPPED delayedResume=false')).toBe('STOPPED')
  })

  it('treats unset settings as null', () => {
    expect(settingValue('null\n')).toBeNull()
    expect(settingValue('1.3\n')).toBe('1.3')
  })
})

describe('parseListening()', () => {
  const header = '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode'
  const listening =
    '   0: 00000000000000000000000000000000:1E61 00000000000000000000000000000000:0000 0A 00000000:00000000 00:00000000 00000000 10343 0 123'
  const timeWait = '   1: 0100007F:B6A1 0100007F:1E61 06 00000000:00000000 03:000010A8 00000000     0        0 0 3'

  it('finds a socket listening on the port', () => {
    expect(parseListening([header, timeWait, listening].join('\n'), 7777)).toBe(true)
  })

  it('ignores connections that only involve the port', () => {
    expect(parseListening([header, timeWait].join('\n'), 7777)).toBe(false)
  })

  it('is null when the tables could not be read', () => {
    expect(parseListening('', 7777)).toBeNull()
    expect(parseListening(header, 7777)).toBeNull()
  })
})
