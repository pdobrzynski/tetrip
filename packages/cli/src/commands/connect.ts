import { Command } from 'commander'
import { execFile, spawn } from 'child_process'
import { promisify } from 'util'
import * as grpc from '@grpc/grpc-js'
import { loadConfig } from '../config'

const execFileAsync = promisify(execFile)

/** Device-side port the daemon always listens on. */
const DAEMON_PORT = 7777
/** First host-side port used for the readiness check. device[n] → BASE + n. */
const DEVICE_BASE_PORT = 7777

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

    // ── Resolve device list ────────────────────────────────────────────────

    let devices: Array<{ serial: string; name?: string }>

    if (opts.serial) {
      // Single-device mode — backward-compatible behaviour.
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

    // ── Connect in parallel ────────────────────────────────────────────────

    console.log(`Connecting ${devices.length} device(s)...`)

    const results = await Promise.allSettled(
      devices.map((d, i) => connectDevice(d.serial, DEVICE_BASE_PORT + i, timeout))
    )

    let anyFailed = false
    for (let i = 0; i < devices.length; i++) {
      const r = results[i]!
      const dev = devices[i]!
      const tag = dev.name ? ` (${dev.name})` : ''
      if (r.status === 'fulfilled') {
        console.log(`  ✓  ${dev.serial}${tag}`)
      } else {
        console.error(`  ✗  ${dev.serial}${tag} — ${(r as PromiseRejectedResult).reason.message}`)
        anyFailed = true
      }
    }

    if (anyFailed) process.exit(1)
    console.log('\nAll daemons ready. Run `moblight run` to start tests.')
  })

// ── Helpers ───────────────────────────────────────────────────────────────────

async function detectDevices(): Promise<Array<{ serial: string }>> {
  try {
    const { stdout } = await execFileAsync('adb', ['devices'])
    return stdout
      .split('\n')
      .slice(1)
      .filter((l) => l.includes('\tdevice'))
      .map((l) => ({ serial: l.split('\t')[0]!.trim() }))
  } catch {
    return []
  }
}

/**
 * Opens a port forward for `serial`, starts the daemon process (detached),
 * then waits until the daemon accepts gRPC connections.
 *
 * The port forward is left in place after the call — `moblight run` reuses it.
 */
async function connectDevice(serial: string, localPort: number, timeoutMs: number): Promise<void> {
  const serialArgs = ['-s', serial]

  // Forward host localPort → device DAEMON_PORT so the readiness check below
  // (and any subsequent Device.connect()) can reach the daemon.
  await execFileAsync('adb', [...serialArgs, 'forward', `tcp:${localPort}`, `tcp:${DAEMON_PORT}`])

  // Start daemon detached — -w keeps the adb connection alive, which is
  // required for the instrumentation to keep running on the device.
  const child = spawn(
    'adb',
    [...serialArgs, 'shell', 'am', 'instrument', '-w', 'com.moblight.daemon/.DaemonInstrumentation'],
    { detached: true, stdio: 'ignore' }
  )
  child.unref()

  // Block until the daemon accepts gRPC or the timeout elapses.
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
          reject(new Error(`Daemon on ${address} did not start within ${timeoutMs}ms — is the APK installed?`))
        } else {
          check()
        }
      })
    }
    check()
  })
}
