import { Command } from 'commander'
import { execFile, spawn } from 'child_process'
import { promisify } from 'util'
import * as grpc from '@grpc/grpc-js'

const execFileAsync = promisify(execFile)

export const connectCommand = new Command('connect')
  .description('Open ADB tunnel and start the moblight daemon on the device')
  .option('-s, --serial <serial>', 'Target a specific device by serial')
  .option('--timeout <ms>', 'How long to wait for daemon to be ready', '15000')
  .action(async (opts) => {
    const serial: string | undefined = opts.serial
    const timeout = parseInt(opts.timeout, 10)

    // 1. Verify a device is present
    console.log('Detecting device...')
    const { stdout } = await execFileAsync('adb', ['devices'])
    const lines = stdout.split('\n').slice(1).filter(l => l.includes('\tdevice'))
    if (lines.length === 0) {
      console.error('No device found. Connect via USB and enable USB debugging.')
      process.exit(1)
    }
    const target = serial ?? lines[0].split('\t')[0]
    console.log(`Using device: ${target}`)

    // 2. Forward port
    console.log('Opening ADB tunnel on port 7777...')
    const serialArgs = serial ? ['-s', serial] : []
    await execFileAsync('adb', [...serialArgs, 'forward', 'tcp:7777', 'tcp:7777'])

    // 3. Start daemon — detached so it outlives this process.
    // -w keeps the adb connection alive, which is required for the instrumentation
    // to stay running on the device. stdio: 'ignore' + unref() lets the CLI exit
    // immediately while the daemon keeps running in the background.
    console.log('Starting daemon...')
    const child = spawn('adb', [
      ...serialArgs,
      'shell', 'am', 'instrument', '-w',
      'com.moblight.daemon/.DaemonInstrumentation',
    ], {
      detached: true,
      stdio: 'ignore',
    })
    child.unref()

    // 4. Poll via gRPC until the daemon is actually accepting connections.
    // A raw TCP check would give a false positive here — ADB's host-side
    // port-forwarding listener accepts TCP immediately after `adb forward`,
    // regardless of whether the daemon is listening on the device side.
    console.log('Waiting for daemon to be ready...')
    await waitForGrpc('localhost:7777', timeout)

    console.log('Ready. Run `moblight run <test-file>` to execute a test.')
  })

function waitForGrpc(address: string, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const channel = new grpc.Channel(address, grpc.credentials.createInsecure(), {})
    const deadline = new Date(Date.now() + timeoutMs)

    function tryNext() {
      const state = channel.getConnectivityState(true)
      if (state === grpc.connectivityState.READY) {
        channel.close()
        resolve()
        return
      }
      channel.watchConnectivityState(state, deadline, (err?: Error) => {
        if (err) {
          channel.close()
          reject(new Error(`Daemon did not start within ${timeoutMs}ms. Is the APK installed?`))
        } else {
          tryNext()
        }
      })
    }
    tryNext()
  })
}
