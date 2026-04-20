import { Command } from 'commander'
import { execFile, spawn } from 'child_process'
import { promisify } from 'util'
import * as grpc from '@grpc/grpc-js'
import { loadConfig } from '../config'

const execFileAsync = promisify(execFile)

/** Device-side port the daemon always listens on. */
const DAEMON_PORT      = 7777
/** First host-side port assigned to device[0]. device[n] gets DEVICE_BASE_PORT + n. */
const DEVICE_BASE_PORT = 7777
/** Default port for the AllocationServer. */
const POOL_PORT        = 7700

export const runCommand = new Command('run')
  .description('Discover devices, verify daemons, and run the test suite in parallel')
  .argument('[patterns...]', 'Test file glob patterns — forwarded to Vitest (default: vitest config)')
  .option('-s, --serial <serials>', 'Comma-separated device serials (overrides config and auto-detect)')
  .option('-w, --workers <n>', 'Parallel workers (default: one per device)')
  .option('--skip-check', 'Skip daemon reachability check')
  .action(async (patterns: string[], opts: {
    serial?: string
    workers?: string
    skipCheck?: boolean
  }) => {
    const config = await loadConfig()

    // ── 1. Resolve device list ─────────────────────────────────────────────

    let devices: Array<{ serial: string; name?: string }>

    if (opts.serial) {
      devices = opts.serial.split(',').map(s => ({ serial: s.trim() })).filter(d => d.serial)
    } else if (config.devices?.length) {
      devices = config.devices
    } else {
      process.stdout.write('No devices configured — detecting via adb...\n')
      devices = await detectDevices()
    }

    if (devices.length === 0) {
      console.error(
        'No devices found.\n' +
        'Connect a device via USB or list devices in moblight.config.ts'
      )
      process.exit(1)
    }

    // Assign a stable host-side port to each device:
    //   device[0] → localhost:7777, device[1] → localhost:7778, …
    const pool = devices.map((d, i) => ({ ...d, localPort: DEVICE_BASE_PORT + i }))

    console.log(`\nDevices (${pool.length}):`)
    for (const d of pool) {
      const tag = d.name ? ` (${d.name})` : ''
      console.log(`  ${d.serial}${tag}  →  localhost:${d.localPort}`)
    }

    // ── 2. Verify daemons ──────────────────────────────────────────────────

    if (!opts.skipCheck) {
      console.log('\nChecking daemons...')
      // Cap individual check timeout to 5 s even if daemon.timeout is higher —
      // we want a quick fail, not a 15-second hang per device.
      const checkTimeout = Math.min(config.daemon?.timeout ?? 15_000, 5_000)

      const results = await Promise.all(
        pool.map(d => checkDaemon(d.serial, d.localPort, checkTimeout))
      )

      const failed = pool.filter((_, i) => !results[i])
      if (failed.length > 0) {
        console.error('\nDaemon not reachable on:')
        for (const d of failed) {
          console.error(`  ${d.serial}  —  run: moblight connect -s ${d.serial}`)
        }
        process.exit(1)
      }
      console.log('All daemons ready.')
    }

    // ── 3. Spawn test runner ───────────────────────────────────────────────

    const workerCount  = opts.workers ? parseInt(opts.workers, 10) : pool.length
    const testPatterns = patterns.length > 0 ? patterns : (config.testMatch ?? [])
    const runner       = config.runner ?? 'vitest'
    const args         = ['run', ...testPatterns]

    console.log(`\nStarting ${runner} — ${workerCount} worker(s)\n`)

    const child = spawn('npx', [runner, ...args], {
      stdio: 'inherit',
      // shell is required on Windows for npx to resolve correctly.
      shell: process.platform === 'win32',
      env: {
        ...process.env,
        // MOBLIGHT_WORKERS is read by vitest.config.ts to set maxWorkers before
        // any worker spawns. It must be set here, not in globalSetup, because
        // globalSetup runs after Vitest has already determined the worker count.
        MOBLIGHT_WORKERS:   String(workerCount),
        // Pool server port: honoured by vitest.setup.ts and PoolClient in workers.
        MOBLIGHT_POOL_PORT: String(process.env.MOBLIGHT_POOL_PORT ?? POOL_PORT),
        // Trace config — propagated to every worker so makeTest() picks up
        // project-wide defaults without requiring per-file options.
        ...(config.trace?.mode        && { MOBLIGHT_TRACE_MODE:   config.trace.mode }),
        ...(config.trace?.screenshots && { MOBLIGHT_SCREENSHOTS:  config.trace.screenshots }),
        ...(config.trace?.outputDir   && { MOBLIGHT_TRACE_DIR:    config.trace.outputDir }),
      },
    })

    child.on('error', err => {
      console.error(`Failed to start test runner: ${err.message}`)
      process.exit(1)
    })
    child.on('exit', code => process.exit(code ?? 0))
  })

// ── Helpers ───────────────────────────────────────────────────────────────────

async function detectDevices(): Promise<Array<{ serial: string }>> {
  try {
    const { stdout } = await execFileAsync('adb', ['devices'])
    return stdout
      .split('\n')
      .slice(1)
      .filter(l => l.includes('\tdevice'))
      .map(l => ({ serial: l.split('\t')[0].trim() }))
  } catch {
    return []
  }
}

/**
 * Opens an ADB port forward for this device, probes the gRPC channel, and
 * leaves the forward in place — vitest.setup.ts will reuse it immediately.
 */
async function checkDaemon(serial: string, localPort: number, timeoutMs: number): Promise<boolean> {
  try {
    // Always forward to 7777 device-side — that is where the daemon listens.
    await execFileAsync('adb', ['-s', serial, 'forward', `tcp:${localPort}`, `tcp:${DAEMON_PORT}`])
    return await probeGrpc(`localhost:${localPort}`, timeoutMs)
  } catch {
    return false
  }
}

/**
 * Non-throwing gRPC channel probe. Returns true once the channel reaches READY
 * or false if the deadline passes first.
 * Mirrors the retry loop in connect.ts so transient state changes (e.g.
 * CONNECTING → TRANSIENT_FAILURE) don't cause a premature false.
 */
function probeGrpc(address: string, timeoutMs: number): Promise<boolean> {
  return new Promise(resolve => {
    const channel  = new grpc.Channel(address, grpc.credentials.createInsecure(), {})
    const deadline = new Date(Date.now() + timeoutMs)

    function check() {
      const state = channel.getConnectivityState(true)
      if (state === grpc.connectivityState.READY) {
        channel.close()
        resolve(true)
        return
      }
      channel.watchConnectivityState(state, deadline, err => {
        if (err) {
          channel.close()
          resolve(false)  // deadline expired
        } else {
          check()  // state changed but not yet READY — try again
        }
      })
    }

    check()
  })
}
