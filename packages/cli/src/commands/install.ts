import { Command } from 'commander'
import { execFile } from 'child_process'
import { promisify } from 'util'
import path from 'path'
import fs from 'fs'
import { loadConfig } from '../config'
import { detectDevices } from '../adb'

const execFileAsync = promisify(execFile)

function findCliPackageRoot(): string {
  let dir = __dirname
  while (true) {
    const pkgPath = path.join(dir, 'package.json')
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8')) as { name?: string }
      if (pkg.name === 'moblight' || pkg.name === '@moblight/cli') return dir
    }
    const parent = path.dirname(dir)
    if (parent === dir) throw new Error('Could not locate moblight package root')
    dir = parent
  }
}

export const installCommand = new Command('install')
  .description(
    'Install the moblight daemon APK on connected devices.\n' +
      'With no --serial flag, installs on ALL devices (from config or adb auto-detect) in parallel.',
  )
  .option('-s, --serial <serial>', 'Target a specific device by serial')
  .action(async (opts: { serial?: string }) => {
    const config = await loadConfig()

    let apkPath: string
    if (config.daemon?.apkPath) {
      apkPath = path.resolve(process.cwd(), config.daemon.apkPath)
      console.log(`Using custom APK from config: ${apkPath}`)
    } else {
      const pkgRoot = findCliPackageRoot()
      apkPath = path.join(pkgRoot, 'apks', 'moblight-daemon.apk')
    }

    if (!fs.existsSync(apkPath)) {
      console.error(`Daemon APK not found at: ${apkPath}`)
      console.error('Build the daemon with: cd packages/daemon && ./gradlew assembleDebug')
      process.exit(1)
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
        console.error(`\x1b[41m ${dev.serial}${tag} — ${(r as PromiseRejectedResult).reason.message} \x1b[0m`)
        anyFailed = true
      }
    }

    if (anyFailed) process.exit(1)
    console.log('\nDaemon installed. Run `moblight connect` to start it.')
  })

async function installOnDevice(serial: string, apkPath: string): Promise<void> {
  const serialArgs = ['-s', serial]
  await execFileAsync('adb', [...serialArgs, 'install', '-r', '-t', apkPath])
  await execFileAsync('adb', [
    ...serialArgs,
    'shell',
    'pm',
    'grant',
    'com.moblight.daemon',
    'android.permission.WRITE_SECURE_SETTINGS',
  ])
}
