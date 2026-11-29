import { Command } from 'commander'
import * as grpc from '@grpc/grpc-js'
import { loadConfig } from '../config'
import { detectDevices, execAdb } from '../adb'
import { buildOutputFile, buildReporters, configEnv, selectDevices } from '../runOptions'
import { localPortsFor } from '../ports'
import { connectDevice } from './connect'

const SUPPORTED_VITEST = '^4 || ^5'

// A running daemon accepts a connection within milliseconds; this only bounds
// how long `run` takes to report one that isn't running.
const DAEMON_PROBE_MS = 3_000
async function loadVitestNode(): Promise<typeof import('vitest/node')> {
  try {
    return await import('vitest/node')
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ERR_MODULE_NOT_FOUND' || code === 'MODULE_NOT_FOUND') {
      console.error(
        `[tetrip] vitest is not installed in this project.\n` +
          `Install it as a dev dependency:  npm install --save-dev vitest@${SUPPORTED_VITEST}`
      )
      process.exit(1)
    }
    throw err
  }
}

export const runCommand = new Command('run')
  .description('Discover devices, verify daemons, and run the test suite in parallel')
  .argument('[patterns...]', 'Test file glob patterns - forwarded to Vitest (default: vitest config)')
  .option('-s, --serial <serials>', 'Comma-separated device serials (overrides config and auto-detect)')
  .option('--no-device', 'Run without devices, even if one is connected: tests that use a device are skipped')
  .option('-w, --workers <n>', 'Parallel workers (default: one per device)')
  .option(
    '--reporter <names>',
    'Comma-separated Vitest reporters (e.g. verbose,json), in place of the config reporters'
  )
  .option('-t, --test-name-pattern <pattern>', 'Run only tests whose name matches (a regular expression, as Vitest -t)')
  .option('--skip-check', 'Skip daemon reachability check')
  .option('--auto-connect', 'Start daemon on unreachable devices instead of failing')
  .action(
    async (
      patterns: string[],
      opts: {
        serial?: string
        /** false with --no-device. */
        device: boolean
        workers?: string
        reporter?: string
        testNamePattern?: string
        skipCheck?: boolean
        autoConnect?: boolean
      }
    ) => {
      const config = await loadConfig()
      const { AllocationServer, DEVICE_BASE_PORT } = await import('@tetrip/client/pool')
      const localPortBase = config.daemon?.port ?? DEVICE_BASE_PORT

      const noDevice = !opts.device
      const selected = selectDevices(opts, config)
      if ('error' in selected) {
        console.error(selected.error)
        process.exit(1)
      }

      let devices = 'devices' in selected ? selected.devices : []
      if ('detect' in selected) {
        process.stdout.write('No devices configured - detecting via adb...\n')
        devices = await detectDevices()
      }

      const ports = await localPortsFor(
        devices.map((d) => d.serial),
        localPortBase
      )
      const pool = devices.map((d, i) => ({ ...d, localPort: ports[i]! }))

      if (noDevice) {
        console.log('\nNo devices (--no-device) - tests that use a device are skipped.')
      } else if (pool.length === 0) {
        // API-only tests need no device; a test that uses one fails with "this test needs a device".
        console.log('\nNo devices found - running tests that need none.')
      } else {
        console.log(`\nDevices (${pool.length}):`)
        for (const d of pool) {
          const tag = d.name ? ` (${d.name})` : ''
          console.log(`  ${d.serial}${tag}  →  localhost:${d.localPort}`)
        }
      }

      if (!opts.skipCheck && pool.length > 0) {
        console.log('\nChecking daemons...')
        const startTimeout = Math.max(config.daemon?.timeout ?? 15_000, 1_000)

        const results = await Promise.all(pool.map((d) => checkDaemon(d.serial, d.localPort, DAEMON_PROBE_MS)))
        const failed = pool.filter((_, i) => !results[i])

        if (failed.length > 0) {
          if (!opts.autoConnect) {
            console.error('\nDaemon not reachable on:')
            for (const d of failed) {
              console.error(`  ${d.serial}  -  run: tetrip connect -s ${d.serial}`)
            }
            console.error('\nOr pass --auto-connect to start missing daemons automatically.')
            process.exit(1)
          }

          console.log('\nStarting daemons...')
          const connectResults = await Promise.allSettled(
            failed.map((d) => connectDevice(d.serial, d.localPort, startTimeout))
          )
          let anyFailed = false
          for (let i = 0; i < failed.length; i++) {
            const r = connectResults[i]!
            const dev = failed[i]!
            const tag = dev.name ? ` (${dev.name})` : ''
            if (r.status === 'fulfilled') {
              console.log(`  ✓  ${dev.serial}${tag}`)
            } else {
              console.error(`  ✗  ${dev.serial}${tag} - ${(r as PromiseRejectedResult).reason.message}`)
              anyFailed = true
            }
          }
          if (anyFailed) process.exit(1)
        }

        const { checkDaemonAt } = await import('@tetrip/client/internal')
        const versions = await Promise.allSettled(
          pool.map((d) => checkDaemonAt(d.localPort, DAEMON_PROBE_MS, d.serial))
        )
        const incompatible = versions.flatMap((r, i) =>
          r.status === 'rejected' ? [[pool[i]!, r.reason] as const] : []
        )
        if (incompatible.length > 0) {
          for (const [d, reason] of incompatible) console.error(`\n  ${d.serial}: ${(reason as Error).message}`)
          process.exit(1)
        }

        console.log('All daemons ready.')
      }

      const workerCount = opts.workers ? parseInt(opts.workers, 10) : Math.max(pool.length, 1)
      const envPoolPort = process.env.TETRIP_POOL_PORT ? parseInt(process.env.TETRIP_POOL_PORT, 10) : 0
      const poolDevices = pool.map((d) => ({ serial: d.serial, port: d.localPort, name: d.name }))

      const server = new AllocationServer()
      // A daemon that stops mid-run is started again for the next test (see the device fixture).
      const restartTimeout = Math.max(config.daemon?.timeout ?? 15_000, 1_000)
      server.setDaemonRestarter((d) => connectDevice(d.serial, d.port, restartTimeout))
      await server.start(poolDevices, envPoolPort)
      process.env.TETRIP_POOL_PORT = String(server.port)

      if (poolDevices.length > 0) {
        const names = poolDevices.map((d) => `${d.serial}:${d.port}${d.name ? ` (${d.name})` : ''}`).join(', ')
        console.log(`[tetrip] pool ready - ${poolDevices.length} device(s): ${names}`)
      }
      if (noDevice) process.env.TETRIP_NO_DEVICE = '1'
      else delete process.env.TETRIP_NO_DEVICE

      Object.assign(process.env, configEnv(config, process.env))

      // testMatch decides which files are tests (globs, as Vitest's `include`); paths
      // given on the command line then narrow that set (Vitest filters).
      const testInclude = config.testMatch?.length ? config.testMatch : undefined

      const restoreAnimations =
        config.animations === false && pool.length > 0 ? await disableAnimations(pool.map((d) => d.serial)) : null
      const finish = async (code: number): Promise<never> => {
        await server.stop()
        await restoreAnimations?.()
        process.exit(code)
      }
      const stop = () => void finish(130)
      for (const signal of STOP_SIGNALS) process.once(signal, stop)
      onParentGone(stop)

      console.log(`\nStarting tetrip - ${workerCount} worker(s)\n`)

      try {
        const reporters = buildReporters(
          opts.reporter ? opts.reporter.split(',').map((r) => r.trim()) : config.reporter
        )
        const vitestNode = await loadVitestNode()
        const vitest = await vitestNode.startVitest(
          'test',
          patterns,
          {
            globals: true,
            maxWorkers: workerCount,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            reporters: reporters as any,
            outputFile: buildOutputFile(reporters, config),
            ...(opts.testNamePattern && { testNamePattern: opts.testNamePattern }),
            ...(config.timeout != null && { testTimeout: config.timeout }),
            ...(config.hookTimeout != null && { hookTimeout: config.hookTimeout }),
            ...(config.bail != null && { bail: config.bail }),
            ...(config.slowTestThreshold != null && { slowTestThreshold: config.slowTestThreshold }),
          },
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          { configFile: false, ...(testInclude && { test: { include: testInclude } }) } as any
        )

        if (noDevice) reportSkippedForNoDevice(vitest.state.getFiles())
        const failed = vitest.state.getFailedFilepaths().length > 0
        await vitest.close()
        await finish(failed ? 1 : 0)
      } catch (err) {
        console.error('Test runner error:', (err as Error).message)
        await finish(1)
      }
    }
  )

/**
 * Signals that stop a run. Exiting ends the Vitest workers too: they hang up
 * when this process's IPC channel closes. SIGHUP is a closed console window on
 * Windows, SIGBREAK is Ctrl+Break.
 */
const STOP_SIGNALS: NodeJS.Signals[] =
  process.platform === 'win32' ? ['SIGINT', 'SIGHUP', 'SIGBREAK'] : ['SIGINT', 'SIGTERM', 'SIGHUP']

/**
 * Calls `stop` once the process that started this one is gone. Windows has no
 * process groups: when npm, a shell or a task runner above `tetrip run` is
 * killed, this process gets no signal and would go on driving the devices.
 */
function onParentGone(stop: () => void): void {
  if (process.platform !== 'win32') return
  const parent = process.ppid
  const timer = setInterval(() => {
    try {
      process.kill(parent, 0)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ESRCH') return
      clearInterval(timer)
      console.error('\n[tetrip] the process that started this run is gone - stopping.')
      stop()
    }
  }, 1_000)
  timer.unref()
}

/** Turns animations off on every device; the returned function turns them back on. */
async function disableAnimations(serials: string[]): Promise<() => Promise<void>> {
  const { disableAnimations } = await import('@tetrip/client/internal')
  const restores = await Promise.all(serials.map((serial) => disableAnimations(serial)))
  console.log('Animations off for this run.')
  return async () => {
    await Promise.allSettled(restores.map((restore) => restore()))
  }
}

/**
 * With --no-device, names the tests that were skipped and why: Vitest's
 * default reporter folds a file whose tests all passed or were skipped.
 */
function reportSkippedForNoDevice(files: Array<{ tasks: unknown[] }>): void {
  type Task = {
    name: string
    type: string
    tasks?: Task[]
    meta?: { skipReason?: string }
    result?: { state?: string }
  }
  const skipped: Task[] = []
  const walk = (tasks: Task[]) => {
    for (const t of tasks) {
      if (t.tasks) walk(t.tasks)
      else if (t.result?.state === 'skip' && t.meta?.skipReason) skipped.push(t)
    }
  }
  walk(files as Task[])
  if (skipped.length === 0) return
  console.log(`\n${skipped.length} test(s) skipped - ${skipped[0]!.meta!.skipReason}:`)
  for (const t of skipped.slice(0, 20)) console.log(`  ↓ ${t.name}`)
  if (skipped.length > 20) console.log(`  … and ${skipped.length - 20} more`)
}

async function checkDaemon(serial: string, localPort: number, timeoutMs: number): Promise<boolean> {
  try {
    const { DEVICE_BASE_PORT } = await import('@tetrip/client/pool')
    await execAdb(['-s', serial, 'forward', `tcp:${localPort}`, `tcp:${DEVICE_BASE_PORT}`])
    return await probeGrpc(`localhost:${localPort}`, timeoutMs)
  } catch {
    return false
  }
}

function probeGrpc(address: string, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const channel = new grpc.Channel(address, grpc.credentials.createInsecure(), {})
    const deadline = new Date(Date.now() + timeoutMs)

    function check() {
      const state = channel.getConnectivityState(true)
      if (state === grpc.connectivityState.READY) {
        channel.close()
        resolve(true)
        return
      }
      channel.watchConnectivityState(state, deadline, (err) => {
        if (err) {
          channel.close()
          resolve(false)
        } else {
          check()
        }
      })
    }

    check()
  })
}
