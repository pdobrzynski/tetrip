import { execFile } from 'child_process'
import { accessSync } from 'fs'
import { promisify } from 'util'
import path from 'path'
import os from 'os'

const execFileAsync = promisify(execFile)

function resolveAdb(): string {
  const isWin = process.platform === 'win32'
  const bin = isWin ? 'adb.exe' : 'adb'

  const candidates: string[] = []

  for (const env of ['ANDROID_HOME', 'ANDROID_SDK_ROOT']) {
    if (process.env[env]) {
      candidates.push(path.join(process.env[env]!, 'platform-tools', bin))
    }
  }

  const home = os.homedir()
  candidates.push(
    path.join(home, 'AppData', 'Local', 'Android', 'Sdk', 'platform-tools', bin),
    path.join(home, 'Library', 'Android', 'sdk', 'platform-tools', bin),
    `/usr/local/bin/${bin}`
  )

  const found = candidates.find((p) => {
    try {
      accessSync(p)
      return true
    } catch {
      return false
    }
  })
  // Fall back to PATH lookup — execFile resolves bare names via execvp / CreateProcess.
  // If adb isn't on PATH either, the first invocation surfaces ENOENT with the bin name.
  return found ?? bin
}

let cachedAdb: string | null = null
function adb(): string {
  return (cachedAdb ??= resolveAdb())
}

export class AdbTunnel {
  private constructor(
    private readonly serial: string | undefined,
    readonly localPort: number,
    readonly remotePort: number
  ) {}

  /**
   * @param localPort  Host-side port that GrpcClient connects to. Default 7777.
   * @param remotePort Device-side port the daemon listens on. Always 7777 —
   *                   only exposed here so tests can override without rebuilding.
   */
  static async open(serial?: string, localPort = 7777, remotePort = 7777): Promise<AdbTunnel> {
    const args = serial
      ? ['-s', serial, 'forward', `tcp:${localPort}`, `tcp:${remotePort}`]
      : ['forward', `tcp:${localPort}`, `tcp:${remotePort}`]

    await execFileAsync(adb(), args)
    return new AdbTunnel(serial, localPort, remotePort)
  }

  async shell(command: string): Promise<string> {
    const args = [...(this.serial ? ['-s', this.serial] : []), 'shell', command]
    const { stdout } = await execFileAsync(adb(), args)
    return stdout
  }

  async close(): Promise<void> {
    const args = this.serial
      ? ['-s', this.serial, 'forward', '--remove', `tcp:${this.localPort}`]
      : ['forward', '--remove', `tcp:${this.localPort}`]

    await execFileAsync(adb(), args)
  }
}
