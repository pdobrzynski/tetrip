import { Command } from 'commander'
import { loadConfig } from '../config'
import { detectDevices, execAdb } from '../adb'
import { localPortsFor } from '../ports'
import { undoLeftovers } from './connect'

export const disconnectCommand = new Command('disconnect')
  .description('Stop the tetrip daemon and remove the ADB port forward')
  .option('-s, --serial <serial>', 'Target a specific device by serial')
  .action(async (opts: { serial?: string }) => {
    const config = await loadConfig()
    const { DEVICE_BASE_PORT } = await import('@tetrip/client/pool')
    const localPortBase = config.daemon?.port ?? DEVICE_BASE_PORT

    let devices: Array<{ serial: string; name?: string }>
    if (opts.serial) {
      devices = [{ serial: opts.serial }]
    } else if (config.devices?.length) {
      devices = config.devices
    } else {
      devices = await detectDevices()
    }

    if (devices.length === 0) {
      console.error('No devices found.')
      process.exit(1)
    }

    const ports = await localPortsFor(
      devices.map((d) => d.serial),
      localPortBase
    )
    await Promise.all(devices.map((d, i) => disconnectOne(d.serial, ports[i]!)))
  })

const NOTIFICATION_LISTENER = 'com.tetrip.daemon/com.tetrip.daemon.bridge.NotificationWatcher'

async function disconnectOne(serial: string, localPort: number): Promise<void> {
  const { removeToken } = await import('@tetrip/client/internal')
  const serialArgs = ['-s', serial]
  removeToken(serial)
  await undoLeftovers(serial).catch(() => {})
  // The daemon allows its notification listener on start; without the revoke the system keeps it bound.
  await execAdb([...serialArgs, 'shell', 'cmd', 'notification', 'disallow_listener', NOTIFICATION_LISTENER]).catch(
    () => {}
  )
  try {
    await execAdb([...serialArgs, 'shell', 'am', 'force-stop', 'com.tetrip.daemon'])
    console.log(`  ${serial}  daemon stopped`)
  } catch {
    console.warn(`  ${serial}  daemon was not running`)
  }
  try {
    await execAdb([...serialArgs, 'forward', '--remove', `tcp:${localPort}`])
    console.log(`  ${serial}  removed forward tcp:${localPort}`)
  } catch {
    console.warn(`  ${serial}  no forward at tcp:${localPort}`)
  }
}
