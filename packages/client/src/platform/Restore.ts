import { execAdb } from '../transport/adb.js'
import { quoteShellArg } from '../transport/AdbTunnel.js'
import { EmulatorConsole, consolePortOf } from '../transport/EmulatorConsole.js'

/** One command that undoes a device-wide change. */
export type UndoStep = { shell: string[] } | { console: string } | { adb: string[] }

export interface RestoreEntry {
  /** Identifies the setting; the first registration of a key wins, so the original value is kept. */
  key: string
  undo: UndoStep[]
}

/** Where pending undo steps are mirrored on the device, so a crashed run can still be cleaned up. */
export const RESTORE_FILE = '/data/local/tmp/moblight/restore.json'

async function runStep(serial: string, step: UndoStep): Promise<void> {
  if ('shell' in step) {
    await execAdb(['-s', serial, 'shell', step.shell.map(quoteShellArg).join(' ')])
  } else if ('adb' in step) {
    await execAdb(['-s', serial, ...step.adb])
  } else {
    const port = consolePortOf(serial)
    if (port === null) throw new Error(`'${step.console}' needs the emulator console, but ${serial} is not an emulator`)
    await new EmulatorConsole(port).run(step.console)
  }
}

/** Runs the entries' undo steps, newest first. Returns the keys whose undo failed, with the error. */
async function undoAll(serial: string, entries: RestoreEntry[]): Promise<Array<{ key: string; error: string }>> {
  const failed: Array<{ key: string; error: string }> = []
  for (const entry of [...entries].reverse()) {
    for (const step of entry.undo) {
      try {
        await runStep(serial, step)
      } catch (err) {
        failed.push({ key: entry.key, error: (err as Error).message })
      }
    }
  }
  return failed
}

async function writeFile(serial: string, entries: RestoreEntry[]): Promise<void> {
  const script =
    entries.length === 0
      ? `rm -f ${RESTORE_FILE}`
      : `mkdir -p ${RESTORE_FILE.replace(/\/[^/]+$/, '')} && printf %s ${quoteShellArg(JSON.stringify(entries))} > ${RESTORE_FILE}`
  await execAdb(['-s', serial, 'shell', script])
}

/**
 * Device-wide changes made during a test (dark mode, font scale, network,
 * port reverses, …) and how to undo them. Fixtures call {@link runAll} after
 * every test; the list is mirrored to {@link RESTORE_FILE} so the next
 * connection undoes what a crashed run left behind.
 */
export class RestoreRegistry {
  private entries: RestoreEntry[] = []

  constructor(private readonly serial: string) {}

  has(key: string): boolean {
    return this.entries.some((e) => e.key === key)
  }

  /** Remembers how to undo a change. Call it before making the change. */
  async register(entry: RestoreEntry): Promise<void> {
    if (this.has(entry.key)) return
    this.entries.push(entry)
    await writeFile(this.serial, this.entries)
  }

  /** Forgets an entry without running it - for changes the caller has already undone itself. */
  async forget(key: string): Promise<void> {
    if (!this.has(key)) return
    this.entries = this.entries.filter((e) => e.key !== key)
    await writeFile(this.serial, this.entries)
  }

  /** Undoes everything registered, newest first. Failures are returned, not thrown. */
  async runAll(): Promise<Array<{ key: string; error: string }>> {
    if (this.entries.length === 0) return []
    const entries = this.entries
    this.entries = []
    const failed = await undoAll(this.serial, entries)
    await writeFile(this.serial, []).catch(() => {})
    return failed
  }
}

/**
 * Undoes changes left on the device by a run that never cleaned up (crashed
 * worker, killed process). Returns the keys that were restored.
 */
export async function replayRestoreFile(serial: string): Promise<string[]> {
  let raw: string
  try {
    raw = (await execAdb(['-s', serial, 'shell', `cat ${RESTORE_FILE} 2>/dev/null`])).stdout.trim()
  } catch {
    return []
  }
  if (!raw) return []
  let entries: RestoreEntry[]
  try {
    entries = JSON.parse(raw) as RestoreEntry[]
  } catch {
    await writeFile(serial, [])
    return []
  }
  await undoAll(serial, entries)
  await writeFile(serial, [])
  return entries.map((e) => e.key)
}
