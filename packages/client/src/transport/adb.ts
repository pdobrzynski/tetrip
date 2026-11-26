import { execFile } from 'child_process'
import { accessSync } from 'fs'
import { promisify } from 'util'
import path from 'path'
import os from 'os'

const execFileAsync = promisify(execFile)

export const ADB_NOT_FOUND_MESSAGE =
  'adb not found. Install Android SDK Platform-Tools and either add the platform-tools folder to PATH ' +
  'or set ANDROID_HOME to your SDK location.'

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
  // Fall back to PATH lookup - execFile resolves bare names via execvp / CreateProcess.
  return found ?? bin
}

let cachedAdb: string | null = null

/** Path to the adb binary: ANDROID_HOME / ANDROID_SDK_ROOT, the default SDK locations, then PATH. */
export function adbPath(): string {
  return (cachedAdb ??= resolveAdb())
}

/** Runs adb with `args`. A missing adb binary rejects with {@link ADB_NOT_FOUND_MESSAGE}. */
export async function execAdb(
  args: string[],
  { timeout, signal }: { timeout?: number; signal?: AbortSignal } = {}
): Promise<{ stdout: string; stderr: string }> {
  try {
    return await execFileAsync(adbPath(), args, { timeout, signal })
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw new Error(ADB_NOT_FOUND_MESSAGE)
    throw err
  }
}
