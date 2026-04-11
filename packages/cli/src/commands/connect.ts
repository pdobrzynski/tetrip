import { Command } from 'commander'
import { execFile } from 'child_process'
import { promisify } from 'util'
import * as net from 'net'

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

    // 3. Start daemon — fire and forget (it blocks inside the device)
    console.log('Starting daemon...')
    execFile('adb', [
      ...serialArgs,
      'shell', 'am', 'instrument',
      'com.moblight.daemon/.DaemonInstrumentation',
      // no -w flag — that would block this process
    ])

    // 4. Poll localhost:7777 until the gRPC server is accepting connections
    console.log('Waiting for daemon to be ready...')
    await waitForPort(7777, timeout)

    console.log('Ready. Run `moblight run <test-file>` to execute a test.')
  })

function waitForPort(port: number, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + timeoutMs
    const attempt = () => {
      const socket = net.connect(port, '127.0.0.1')
      socket.once('connect', () => { socket.destroy(); resolve() })
      socket.once('error', () => {
        socket.destroy()
        if (Date.now() >= deadline) {
          reject(new Error(`Daemon did not start within ${timeoutMs}ms. Is the APK installed?`))
        } else {
          setTimeout(attempt, 500)
        }
      })
    }
    attempt()
  })
}
