import { Command } from 'commander'
import { loadConfig } from '../config'
import { detectDevices, execAdb } from '../adb'
import { localPortsFor } from '../ports'

export const connectCommand = new Command('connect')
  .description(
    'Start the tetrip daemon on connected devices.\n' +
      'With no --serial flag, connects ALL devices (from config or adb auto-detect) in parallel.'
  )
  .option('-s, --serial <serial>', 'Target a specific device by serial')
  .option('--timeout <ms>', 'How long to wait per daemon to be ready (ms)', '15000')
  .action(async (opts: { serial?: string; timeout: string }) => {
    const timeout = parseInt(opts.timeout, 10)
    const config = await loadConfig()
    const { DEVICE_BASE_PORT } = await import('@tetrip/client/pool')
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

    const ports = await localPortsFor(
      devices.map((d) => d.serial),
      localPortBase
    )
    const results = await Promise.allSettled(devices.map((d, i) => connectDevice(d.serial, ports[i]!, timeout)))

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
    console.log('\nAll daemons ready. Run `tetrip run` to start tests.')
  })

const DAEMON_PACKAGE = 'com.tetrip.daemon'
/** The daemon's package before the rename to tetrip. A running one holds the daemon port. */
export const LEGACY_DAEMON_PACKAGE = 'com.moblight.daemon'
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
 * The port forward is left in place after the call - `tetrip run` reuses it.
 * Each start gets a fresh session token, stored for the clients on this
 * machine; the daemon rejects RPCs without it.
 */
export async function connectDevice(serial: string, localPort: number, timeoutMs: number): Promise<void> {
  const { DEVICE_BASE_PORT } = await import('@tetrip/client/pool')
  const { generateToken, writeToken } = await import('@tetrip/client/internal')
  const serialArgs = ['-s', serial]
  const token = generateToken()

  await execAdb([...serialArgs, 'forward', `tcp:${localPort}`, `tcp:${DEVICE_BASE_PORT}`])
  // Stop a previous instance, so the readiness check below cannot reach the old one.
  await execAdb([...serialArgs, 'shell', 'am', 'force-stop', DAEMON_PACKAGE])
  await execAdb([...serialArgs, 'shell', 'am', 'force-stop', LEGACY_DAEMON_PACKAGE])
  // --no-hidden-api-checks: the daemon waits for window transitions through a
  // UiAutomation test API (UiAutomationBridge.awaitWindowTransitions).
  await execAdb([
    ...serialArgs,
    'shell',
    `nohup am instrument -w --no-hidden-api-checks -e tetripToken ${token} ${DAEMON_INSTRUMENTATION} </dev/null >/dev/null 2>&1 &`,
  ])
  writeToken(serial, token)

  try {
    await waitForDaemon(serial, localPort, timeoutMs)
  } catch (err) {
    const { DaemonRejectedError } = await import('@tetrip/client/internal')
    if (!(err instanceof DaemonRejectedError)) throw err
    // The daemon just started has this token, so whatever answered is something else.
    throw new Error(
      `[tetrip] Something else on the device holds port ${DEVICE_BASE_PORT}, so the daemon could not start: ` +
        'a daemon installed under another package name, or another app. Restart the device, or find and stop the app, then run `tetrip connect` again.'
    )
  }
  await undoLeftovers(serial)
}

/** Undoes device-wide changes (dark mode, network, …) that a crashed test run never restored. */
export async function undoLeftovers(serial: string): Promise<void> {
  const { replayRestoreFile } = await import('@tetrip/client/internal')
  const restored = await replayRestoreFile(serial)
  if (restored.length) console.log(`  ${serial}  undid changes left by an earlier run: ${restored.join(', ')}`)
}

/**
 * Retries the handshake until the daemon answers. A handshake that reaches the
 * daemon but rejects it (outdated APK, lost UiAutomation) fails immediately.
 */
async function waitForDaemon(serial: string, localPort: number, timeoutMs: number): Promise<void> {
  const { checkDaemonAt } = await import('@tetrip/client/internal')
  const deadline = Date.now() + timeoutMs
  for (;;) {
    try {
      await checkDaemonAt(localPort, Math.max(1, Math.min(2_000, deadline - Date.now())), serial)
      return
    } catch (err) {
      if ((err as Error).message.startsWith('[tetrip]')) throw err
    }
    if (Date.now() >= deadline) {
      throw new Error(`Daemon on localhost:${localPort} did not start within ${timeoutMs}ms - is the APK installed?`)
    }
    await new Promise((r) => setTimeout(r, READY_POLL_MS))
  }
}
