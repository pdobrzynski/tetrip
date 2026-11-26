import { Command } from 'commander'
import path from 'path'
import fs from 'fs'
import { loadConfig } from '../config'
import { detectDevices, execAdb } from '../adb'
import { LEGACY_DAEMON_PACKAGE } from './connect'

function findBundledApk(): string {
  let dir = __dirname
  while (true) {
    const candidate = path.join(dir, 'apks', 'tetrip-daemon.apk')
    if (fs.existsSync(candidate)) return candidate
    const parent = path.dirname(dir)
    if (parent === dir) {
      throw new Error(
        'Could not locate the bundled daemon APK (apks/tetrip-daemon.apk). ' +
          'Set daemon.apkPath in tetrip.config.ts to point at a custom APK.'
      )
    }
    dir = parent
  }
}

export const installCommand = new Command('install')
  .description(
    'Install the tetrip daemon APK on connected devices.\n' +
      'With no --serial flag, installs on ALL devices (from config or adb auto-detect) in parallel.'
  )
  .option('-s, --serial <serial>', 'Target a specific device by serial')
  .action(async (opts: { serial?: string }) => {
    const config = await loadConfig()

    let apkPath: string
    if (config.daemon?.apkPath) {
      apkPath = path.resolve(process.cwd(), config.daemon.apkPath)
      console.log(`Using custom APK from config: ${apkPath}`)
      if (!fs.existsSync(apkPath)) {
        console.error(`Daemon APK not found at: ${apkPath}`)
        process.exit(1)
      }
    } else {
      try {
        apkPath = findBundledApk()
      } catch (e) {
        console.error((e as Error).message)
        console.error('The tetrip package looks incomplete - reinstall it.')
        process.exit(1)
      }
    }

    let devices: Array<{ serial: string; name?: string }>

    if (opts.serial) {
      devices = [{ serial: opts.serial }]
    } else if (config.devices?.length) {
      devices = config.devices
    } else {
      process.stdout.write('Detecting devices...\n')
      devices = await detectDevices()
    }

    if (devices.length === 0) {
      console.error('No devices found. Connect a device via USB and enable USB debugging.')
      process.exit(1)
    }

    console.log(`Installing daemon on ${devices.length} device(s)...`)

    const results = await Promise.allSettled(devices.map((d) => installOnDevice(d.serial, apkPath)))

    let anyFailed = false
    for (let i = 0; i < devices.length; i++) {
      const r = results[i]!
      const dev = devices[i]!
      const tag = dev.name ? ` (${dev.name})` : ''
      if (r.status === 'fulfilled') {
        console.log(`\x1b[32m ${dev.serial}${tag} \x1b[0m`)
      } else {
        console.error(`\x1b[41m ${dev.serial}${tag} - ${(r as PromiseRejectedResult).reason.message} \x1b[0m`)
        anyFailed = true
      }
    }

    if (anyFailed) process.exit(1)
    console.log('\nDaemon installed. Run `tetrip connect` to start it.')
  })

async function installOnDevice(serial: string, apkPath: string): Promise<void> {
  const serialArgs = ['-s', serial]
  const { stdout } = await execAdb([...serialArgs, 'shell', 'pm', 'list', 'packages', LEGACY_DAEMON_PACKAGE])
  if (stdout.split(/\r?\n/).some((line) => line.trim() === `package:${LEGACY_DAEMON_PACKAGE}`)) {
    console.log(` ${serial} - removing the pre-rename daemon (${LEGACY_DAEMON_PACKAGE})`)
    await execAdb([...serialArgs, 'uninstall', LEGACY_DAEMON_PACKAGE])
  }
  try {
    await execAdb([...serialArgs, 'install', '-r', '-t', apkPath])
  } catch (err) {
    // A daemon from another build (e.g. a different debug key) blocks the update; it keeps no data worth saving.
    if (!(err as Error).message.includes('INSTALL_FAILED_UPDATE_INCOMPATIBLE')) throw err
    console.log(` ${serial} - installed daemon is signed with another key, reinstalling`)
    await execAdb([...serialArgs, 'uninstall', DAEMON_PACKAGE])
    await execAdb([...serialArgs, 'install', '-t', apkPath])
  }
}

const DAEMON_PACKAGE = 'com.tetrip.daemon'
