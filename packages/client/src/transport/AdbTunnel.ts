import { execAdb } from './adb.js'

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
    const args = [...(this.serial ? ['-s', this.serial] : []), 'shell', command]
    const { stdout } = await execAdb(args)
    return stdout
  }

  /**
   * Runs `script` as-is in the device's shell, for internal commands that need
   * redirection or `;`. Never pass user input here unquoted - use {@link quoteShellArg}.
   */
  async shellScript(script: string): Promise<string> {
    const args = [...(this.serial ? ['-s', this.serial] : []), 'shell', script]
    const { stdout } = await execAdb(args)
    return stdout
  }

  /** Runs an adb command (not a shell command) against this device, e.g. `install` or `reverse`. */
  async adb(...args: string[]): Promise<string> {
    const { stdout } = await execAdb([...(this.serial ? ['-s', this.serial] : []), ...args])
    return stdout
  }

  async close(): Promise<void> {
    const args = this.serial
      ? ['-s', this.serial, 'forward', '--remove', `tcp:${this.localPort}`]
      : ['forward', '--remove', `tcp:${this.localPort}`]

    await execAdb(args)
  }
}
