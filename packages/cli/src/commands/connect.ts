import { Command } from 'commander'
import { loadConfig } from '../config'
import { detectDevices, execAdb } from '../adb'

async function loadPool(): Promise<typeof import('@moblight/client/pool')> {
  return await import('@moblight/client/pool')
}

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

    const results = await Promise.allSettled(devices.map((d, i) => connectDevice(d.serial, localPortBase + i, timeout)))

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

const DAEMON_PACKAGE = 'com.moblight.daemon'
const DAEMON_INSTRUMENTATION = `${DAEMON_PACKAGE}/.DaemonInstrumentation`
const READY_POLL_MS = 250

/**
 * Opens a port forward for `serial`, (re)starts the daemon on the device, then
 * waits until it answers the handshake.
 *
 * The daemon runs detached on the device (nohup, backgrounded), so it does not
 * depend on this adb session: an adb server restart, a USB hiccup or a closed
 * terminal leave it running, and clients reconnect to it. Its UiAutomation
 * connection lives in that `am instrument` process.
 *
 * The port forward is left in place after the call - `moblight run` reuses it.
 * Each start gets a fresh session token, stored for the clients on this
 * machine; the daemon rejects RPCs without it.
 */
export async function connectDevice(serial: string, localPort: number, timeoutMs: number): Promise<void> {
  const { DEVICE_BASE_PORT } = await loadPool()
  const { generateToken, writeToken } = await import('@moblight/client/internal')
  const serialArgs = ['-s', serial]
  const token = generateToken()

  await execAdb([...serialArgs, 'forward', `tcp:${localPort}`, `tcp:${DEVICE_BASE_PORT}`])
  // Stop a previous instance, so the readiness check below cannot reach the old one.
  await execAdb([...serialArgs, 'shell', 'am', 'force-stop', DAEMON_PACKAGE])
  await execAdb([
    ...serialArgs,
    'shell',
    `nohup am instrument -w -e moblightToken ${token} ${DAEMON_INSTRUMENTATION} </dev/null >/dev/null 2>&1 &`,
  ])
  writeToken(serial, token)

  await waitForDaemon(serial, localPort, timeoutMs)
  await undoLeftovers(serial)
}

/** Undoes device-wide changes (dark mode, network, …) that a crashed test run never restored. */
export async function undoLeftovers(serial: string): Promise<void> {
  const { replayRestoreFile } = await import('@moblight/client/internal')
  const restored = await replayRestoreFile(serial)
  if (restored.length) console.log(`  ${serial}  undid changes left by an earlier run: ${restored.join(', ')}`)
}

/**
 * Retries the handshake until the daemon answers. A handshake that reaches the
 * daemon but rejects it (outdated APK, lost UiAutomation) fails immediately.
 */
async function waitForDaemon(serial: string, localPort: number, timeoutMs: number): Promise<void> {
  const { checkDaemonAt } = await import('@moblight/client/internal')
  const deadline = Date.now() + timeoutMs
  for (;;) {
    try {
      await checkDaemonAt(localPort, Math.max(1, Math.min(2_000, deadline - Date.now())), serial)
      return
    } catch (err) {
      if ((err as Error).message.startsWith('[moblight]')) throw err
    }
    if (Date.now() >= deadline) {
      throw new Error(`Daemon on localhost:${localPort} did not start within ${timeoutMs}ms - is the APK installed?`)
    }
    await new Promise((r) => setTimeout(r, READY_POLL_MS))
  }
}
