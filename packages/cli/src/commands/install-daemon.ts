import { Command } from 'commander'
import { execFile } from 'child_process'
import { promisify } from 'util'
import path from 'path'
import fs from 'fs'
import { loadConfig } from '../config'

const execFileAsync = promisify(execFile)

/** Walk up from __dirname until we find the package.json for this CLI package. */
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

export const installDaemonCommand = new Command('install-daemon')
  .description('Install the moblight daemon APK onto a connected device')
  .option('-s, --serial <serial>', 'Target a specific device by serial')
  .action(async (opts) => {
    const config = await loadConfig()

    // Resolve APK path: prefer config override, fall back to bundled APK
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

    // Detect device
    const { stdout: devicesOut } = await execFileAsync('adb', ['devices'])
    const deviceLines = devicesOut
      .split('\n')
      .slice(1)
      .filter((l) => l.includes('\tdevice'))
    if (deviceLines.length === 0) {
      console.error('No device found. Connect a device via USB and enable USB debugging.')
      process.exit(1)
    }

    const target = opts.serial ?? deviceLines[0]!.split('\t')[0]!
    const serialArgs = opts.serial ? ['-s', opts.serial] : []
    console.log(`Installing daemon on ${target}...`)

    // Install APK (-r = replace existing, -t = allow test packages)
    await execFileAsync('adb', [...serialArgs, 'install', '-r', '-t', apkPath])
    console.log('APK installed.')

    // Grant the required permission so the daemon can disable accessibility suppression
    console.log('Granting WRITE_SECURE_SETTINGS permission...')
    await execFileAsync('adb', [
      ...serialArgs,
      'shell',
      'pm',
      'grant',
      'com.moblight.daemon',
      'android.permission.WRITE_SECURE_SETTINGS',
    ])
    console.log('Permission granted.')

    console.log('\nDaemon ready. Run `moblight connect` to start it.')
  })
