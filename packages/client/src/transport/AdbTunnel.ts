import { execFile } from 'child_process'
import { promisify } from 'util'
import path from 'path'
import os from 'os'

const execFileAsync = promisify(execFile)

function resolveAdb(): string {
  const { accessSync } = require('fs') as typeof import('fs')
  const isWin = process.platform === 'win32'
  const bin = isWin ? 'adb.exe' : 'adb'

  const candidates: string[] = []

  for (const env of ['ANDROID_HOME', 'ANDROID_SDK_ROOT']) {
    if (process.env[env]) {
      candidates.push(path.join(process.env[env]!, 'platform-tools', bin))
    }
  }

  // Common default locations
  const home = os.homedir()
  candidates.push(
    path.join(home, 'AppData', 'Local', 'Android', 'Sdk', 'platform-tools', bin),
    path.join(home, 'Library', 'Android', 'sdk', 'platform-tools', bin),
    `/usr/local/bin/${bin}`,
  )

  const found = candidates.find(p => { try { accessSync(p); return true } catch { return false } })
  if (found) return found

  throw new Error(
    `adb not found. Set ANDROID_HOME or add platform-tools to PATH.\nSearched:\n${candidates.join('\n')}`
  )
}

const ADB = resolveAdb()

export class AdbTunnel {
  private constructor(
    private readonly serial: string | undefined,
    readonly localPort: number,
    readonly remotePort: number
  ) {}

  static async open(serial?: string, port = 7777): Promise<AdbTunnel> {
    const args = serial
      ? ['-s', serial, 'forward', `tcp:${port}`, `tcp:${port}`]
      : ['forward', `tcp:${port}`, `tcp:${port}`]

    await execFileAsync(ADB, args)
    return new AdbTunnel(serial, port, port)
  }

  async close(): Promise<void> {
    const args = this.serial
      ? ['-s', this.serial, 'forward', '--remove', `tcp:${this.localPort}`]
      : ['forward', '--remove', `tcp:${this.localPort}`]

    await execFileAsync(ADB, args)
  }
}
