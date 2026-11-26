import { Command } from 'commander'
import { loadConfig } from '../config'
import { detectDevices, execAdb } from '../adb'

const OK = '\x1b[32m✓\x1b[0m'
const NO = '\x1b[31m✗\x1b[0m'

export const doctorCommand = new Command('doctor')
  .description(
    'Show what tetrip can do on each connected device: emulator or real device, API level,\n' +
      'and which features (emulator controls, offline, network throttling, FCM push) work there.'
  )
  .option('-s, --serial <serial>', 'Check one device')
  .option('-a, --app <package>', 'Also report on an installed app: version, debuggable, installer')
  .action(async (opts: { serial?: string; app?: string }) => {
    const config = await loadConfig()
    const devices = opts.serial
      ? [{ serial: opts.serial }]
      : config.devices?.length
        ? config.devices
        : await detectDevices()
    if (devices.length === 0) {
      console.error('No devices found. Connect a device via USB and enable USB debugging.')
      process.exit(1)
    }
    for (const d of devices) {
      await reportDevice(d.serial, opts.app)
      console.log('')
    }
  })

async function reportDevice(serial: string, app: string | undefined): Promise<void> {
  const { detectDeviceInfo, FEATURES, unavailableReason, parseAppInfo } = await import('@tetrip/client/internal')
  const shell = async (script: string) => (await execAdb(['-s', serial, 'shell', script])).stdout
  const info = await detectDeviceInfo(serial, shell)

  const kind =
    info.kind === 'emulator'
      ? 'emulator (console reachable)'
      : info.kind === 'virtual'
        ? 'virtual device (no emulator console from this machine)'
        : 'physical device'
  console.log(`${serial}  ${[info.manufacturer, info.model].filter(Boolean).join(' ')}, API ${info.sdkInt}`)
  console.log(`  kind           ${kind}`)
  console.log(`  connection     ${info.transport === 'usb' ? 'usb / local' : 'network (adb over Wi-Fi)'}`)
  console.log(`  Play services  ${info.hasPlayServices ? 'yes' : 'no'}`)
  if (info.hasPlayServices) {
    // Unset means on. Play Protect can then hold an install over adb until a prompt on the device is answered.
    const verify = (await shell('settings get global verifier_verify_adb_installs')).trim()
    console.log(
      `  verify adb installs  ${verify === '0' ? 'off' : 'on - Play Protect may hold installApp() on a prompt; turn off "Verify apps over USB" in Developer options'}`
    )
  }
  console.log('  features')
  for (const feature of FEATURES) {
    const reason = unavailableReason(feature, info)
    console.log(`    ${reason ? NO : OK} ${feature}${reason ? `  - ${reason}` : ''}`)
  }

  if (app) {
    const appInfo = parseAppInfo(app, await shell(`dumpsys package ${app}`))
    if (!appInfo) {
      console.log(`  app ${app}  not installed`)
      return
    }
    const installer = appInfo.installer ?? 'adb / sideloaded'
    console.log(`  app ${app}`)
    console.log(`    version      ${appInfo.versionName} (${appInfo.versionCode})`)
    console.log(`    debuggable   ${appInfo.debuggable ? 'yes' : 'no'}`)
    console.log(`    installer    ${installer}${appInfo.installer === 'com.android.vending' ? ' (Google Play)' : ''}`)
  }
}
