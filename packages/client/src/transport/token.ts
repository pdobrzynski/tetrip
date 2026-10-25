import { randomBytes } from 'crypto'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { execAdb } from './adb.js'

/**
 * Session tokens: `moblight connect` starts each daemon with a random token
 * and stores it here, one file per device serial. Every RPC carries it, so
 * other apps on the device cannot drive the daemon over its loopback port.
 */

/** Metadata key the daemon checks. */
export const TOKEN_HEADER = 'x-moblight-token'

/** Overrides the stored token, e.g. when the daemon was started outside `moblight connect`. */
const TOKEN_ENV = 'MOBLIGHT_TOKEN'

function tokenDir(): string {
  return path.join(os.homedir(), '.moblight', 'tokens')
}

/** Serials of network devices contain ':', which Windows does not allow in file names. */
function tokenPath(serial: string): string {
  return path.join(tokenDir(), serial.replace(/[^A-Za-z0-9._-]/g, '_'))
}

export function generateToken(): string {
  return randomBytes(32).toString('hex')
}

/** Stores the token of the daemon on `serial`, readable by the current user only. */
export function writeToken(serial: string, token: string): void {
  fs.mkdirSync(tokenDir(), { recursive: true, mode: 0o700 })
  fs.writeFileSync(tokenPath(serial), token, { mode: 0o600 })
}

export function removeToken(serial: string): void {
  fs.rmSync(tokenPath(serial), { force: true })
}

/**
 * The token for the daemon reached through `localhost:port`. Without a
 * serial, the device is the one adb forwards that port to.
 */
export async function tokenFor(port: number, serial?: string): Promise<string | undefined> {
  const fromEnv = process.env[TOKEN_ENV]
  if (fromEnv) return fromEnv
  const device = serial ?? (await serialForwardedTo(port))
  if (!device) return undefined
  try {
    return fs.readFileSync(tokenPath(device), 'utf-8').trim() || undefined
  } catch {
    return undefined
  }
}

/** Parses `adb forward --list` lines: `<serial> tcp:<local> tcp:<remote>`. */
export async function serialForwardedTo(port: number): Promise<string | undefined> {
  try {
    const { stdout } = await execAdb(['forward', '--list'])
    return stdout
      .split('\n')
      .map((line) => line.trim().split(/\s+/))
      .find((parts) => parts[1] === `tcp:${port}`)?.[0]
  } catch {
    return undefined
  }
}
