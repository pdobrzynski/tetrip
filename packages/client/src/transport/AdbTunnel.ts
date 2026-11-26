import { execAdb } from './adb.js'
import { envNumber } from '../utils/env.js'

/**
 * Upper bound for one adb command against the device. None of tetrip's takes
 * near this long; one that does is stuck (a wedged `pm`, a device gone quiet)
 * and would otherwise hang the test until the test runner gives up on it.
 */
const ADB_COMMAND_TIMEOUT_MS = envNumber('TETRIP_ADB_TIMEOUT', 60_000)

const SAFE_ARG = /^[A-Za-z0-9_./:@%+=-]+$/
/** Quotes `s` as one argument for the device's shell. */
export function quoteShellArg(s: string): string {
  if (SAFE_ARG.test(s)) return s
  return "'" + s.replace(/'/g, `'\\''`) + "'"
}

export class AdbTunnel {
  private constructor(
    readonly serial: string | undefined,
    readonly localPort: number,
    readonly remotePort: number
  ) {}

  /**
   * @param localPort  Host-side port that GrpcClient connects to. Default 7777.
   * @param remotePort Device-side port the daemon listens on. Always 7777 -
   *                   only exposed here so tests can override without rebuilding.
   */
  static async open(serial?: string, localPort = 7777, remotePort = 7777): Promise<AdbTunnel> {
    const args = serial
      ? ['-s', serial, 'forward', `tcp:${localPort}`, `tcp:${remotePort}`]
      : ['forward', `tcp:${localPort}`, `tcp:${remotePort}`]

    await execAdb(args)
    return new AdbTunnel(serial, localPort, remotePort)
  }

  /**
   * Run a shell command on the device. Each argv element is shell-quoted before
   * being forwarded, so embedded spaces or `;` in user-supplied values cannot
   * split the command or smuggle additional ones.
   */
  async shell(...argv: string[]): Promise<string> {
    const command = argv.map(quoteShellArg).join(' ')
    return this.run(['shell', command])
  }

  /**
   * Runs `script` as-is in the device's shell, for internal commands that need
   * redirection or `;`. Never pass user input here unquoted - use {@link quoteShellArg}.
   */
  async shellScript(script: string): Promise<string> {
    return this.run(['shell', script])
  }

  /** Runs an adb command (not a shell command) against this device, e.g. `install` or `reverse`. */
  async adb(...args: string[]): Promise<string> {
    return this.run(args)
  }

  private async run(args: string[]): Promise<string> {
    try {
      const { stdout } = await execAdb([...(this.serial ? ['-s', this.serial] : []), ...args], {
        timeout: ADB_COMMAND_TIMEOUT_MS,
      })
      return stdout
    } catch (err) {
      if ((err as { killed?: boolean }).killed)
        throw new Error(
          `[tetrip] adb ${args.join(' ')} did not finish within ${ADB_COMMAND_TIMEOUT_MS}ms - ` +
            'the device stopped answering (set TETRIP_ADB_TIMEOUT to change the limit)'
        )
      throw err
    }
  }

  async close(): Promise<void> {
    const args = this.serial
      ? ['-s', this.serial, 'forward', '--remove', `tcp:${this.localPort}`]
      : ['forward', '--remove', `tcp:${this.localPort}`]

    await execAdb(args)
  }
}
