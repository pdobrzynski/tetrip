import net from 'net'
import { readFileSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'

const CONNECT_TIMEOUT_MS = 1_000
const REPLY_TIMEOUT_MS = 5_000

/** Console port of an Android Emulator serial (`emulator-5554` → 5554), or null for other serials. */
export function consolePortOf(serial: string): number | null {
  const m = /^emulator-(\d+)$/.exec(serial)
  return m ? parseInt(m[1]!, 10) : null
}

/**
 * Splits console output into complete replies. Each reply ends with a line
 * `OK` or `KO: <message>`; text before it is the reply's body.
 */
export function takeReply(buffer: string): { reply: { ok: boolean; body: string } | null; rest: string } {
  const m = /(?:^|\r?\n)(OK|KO:[^\r\n]*)\r?\n/.exec(buffer)
  if (!m) return { reply: null, rest: buffer }
  const end = m.index + m[0].length
  const body = buffer.slice(0, m.index).trim()
  const status = m[1]!
  return {
    reply: { ok: status === 'OK', body: status === 'OK' ? body : `${body}\n${status.slice(3).trim()}`.trim() },
    rest: buffer.slice(end),
  }
}

/**
 * The Android Emulator's control console (telnet protocol on localhost:<port>):
 * telephony, network speed, sensors. Each call opens a connection,
 * authenticates with `~/.emulator_console_auth_token` and runs the commands.
 */
export class EmulatorConsole {
  constructor(private readonly port: number) {}

  /** True if the console accepts a connection - false for emulators that are not on this machine. */
  static async reachable(port: number): Promise<boolean> {
    return new Promise((resolve) => {
      const socket = net.connect(port, '127.0.0.1')
      const done = (ok: boolean) => {
        socket.destroy()
        resolve(ok)
      }
      socket.setTimeout(CONNECT_TIMEOUT_MS, () => done(false))
      socket.once('connect', () => done(true))
      socket.once('error', () => done(false))
    })
  }

  /** Runs `commands` in order and returns each reply body. Rejects on the first `KO`. */
  async run(...commands: string[]): Promise<string[]> {
    const socket = net.connect(this.port, '127.0.0.1')
    let buffer = ''
    let waiting: { resolve: (r: { ok: boolean; body: string }) => void; reject: (e: Error) => void } | null = null
    let failure: Error | null = null

    const flush = () => {
      if (!waiting) return
      const { reply, rest } = takeReply(buffer)
      if (!reply) return
      buffer = rest
      const w = waiting
      waiting = null
      w.resolve(reply)
    }
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => {
      buffer += chunk
      flush()
    })
    const fail = (err: Error) => {
      failure ??= err
      if (waiting) {
        const w = waiting
        waiting = null
        w.reject(err)
      }
    }
    socket.on('error', (err) => fail(new Error(`emulator console on port ${this.port}: ${err.message}`)))
    socket.on('close', () => fail(new Error(`emulator console on port ${this.port} closed the connection`)))

    const nextReply = () =>
      new Promise<{ ok: boolean; body: string }>((resolve, reject) => {
        if (failure) return reject(failure)
        const timer = setTimeout(
          () => reject(new Error(`emulator console on port ${this.port} did not answer`)),
          REPLY_TIMEOUT_MS
        )
        waiting = {
          resolve: (r) => {
            clearTimeout(timer)
            resolve(r)
          },
          reject: (e) => {
            clearTimeout(timer)
            reject(e)
          },
        }
        flush()
      })

    const ask = (command: string) => {
      const reply = nextReply()
      socket.write(`${command}
`)
      return reply
    }

    try {
      const banner = await nextReply()
      if (banner.body.includes('Authentication required')) {
        const auth = await ask(`auth ${readToken()}`)
        if (!auth.ok) throw new Error(`emulator console rejected the auth token: ${auth.body}`)
      }
      const bodies: string[] = []
      for (const command of commands) {
        const reply = await ask(command)
        if (!reply.ok) throw new Error(`emulator console: '${command}' failed: ${reply.body}`)
        bodies.push(reply.body)
      }
      return bodies
    } finally {
      socket.removeAllListeners('close')
      socket.end()
      socket.destroy()
    }
  }
}

function readToken(): string {
  const file = join(homedir(), '.emulator_console_auth_token')
  try {
    return readFileSync(file, 'utf8').trim()
  } catch {
    throw new Error(
      `The emulator console needs the auth token in ${file}, which is missing. Start the emulator once to create it.`
    )
  }
}
