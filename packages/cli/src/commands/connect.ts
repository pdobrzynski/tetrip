import { Command } from 'commander'
import { execFile, spawn } from 'child_process'
import { promisify } from 'util'
import * as grpc from '@grpc/grpc-js'
import { loadConfig } from '../config'
import { detectDevices } from '../adb'

async function loadPool(): Promise<typeof import('@moblight/client/pool')> {
  return await import('@moblight/client/pool')
}

const execFileAsync = promisify(execFile)

export const connectCommand = new Command('connect')
  .description(
    'Start the moblight daemon on connected devices.\n' +
      'With no --serial flag, connects ALL devices (from config or adb auto-detect) in parallel.'
  )
  .option('-s, --serial <serial>', 'Target a specific device by serial')
  .option('--timeout <ms>', 'How long to wait per daemon to be ready (ms)', '15000')
  .action(async (opts: { serial?: string; timeout: string }) => {
    const timeout = parseInt(opts.timeout, 10)
    const config = await loadConfig()
    const { DEVICE_BASE_PORT } = await loadPool()
    const localPortBase = config.daemon?.port ?? DEVICE_BASE_PORT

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

    console.log(`Connecting ${devices.length} device(s)...`)

    const results = await Promise.allSettled(
      devices.map((d, i) => connectDevice(d.serial, localPortBase + i, timeout))
    )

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
    console.log('\nAll daemons ready. Run `moblight run` to start tests.')
  })

/**
 * Opens a port forward for `serial`, starts the daemon process (detached),
 * then waits until the daemon accepts gRPC connections.
 *
 * The port forward is left in place after the call - `moblight run` reuses it.
 */
export async function connectDevice(serial: string, localPort: number, timeoutMs: number): Promise<void> {
  const { DEVICE_BASE_PORT } = await loadPool()
  const serialArgs = ['-s', serial]

  await execFileAsync('adb', [...serialArgs, 'forward', `tcp:${localPort}`, `tcp:${DEVICE_BASE_PORT}`])

  const child = spawn(
    'adb',
    [...serialArgs, 'shell', 'am', 'instrument', '-w', 'com.moblight.daemon/.DaemonInstrumentation'],
    { detached: true, stdio: 'ignore' }
  )
  child.unref()

  await waitForGrpc(`localhost:${localPort}`, timeoutMs)
}

function waitForGrpc(address: string, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const channel = new grpc.Channel(address, grpc.credentials.createInsecure(), {})
    const deadline = new Date(Date.now() + timeoutMs)

    function check() {
      const state = channel.getConnectivityState(true)
      if (state === grpc.connectivityState.READY) {
        channel.close()
        resolve()
        return
      }
      channel.watchConnectivityState(state, deadline, (err) => {
        if (err) {
          channel.close()
          reject(new Error(`Daemon on ${address} did not start within ${timeoutMs}ms - is the APK installed?`))
        } else {
          check()
        }
      })
    }
    check()
  })
}
