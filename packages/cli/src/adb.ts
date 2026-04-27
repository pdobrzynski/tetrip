import { execFile } from 'child_process'
import { promisify } from 'util'

const execFileAsync = promisify(execFile)

export async function detectDevices(): Promise<Array<{ serial: string }>> {
  try {
    const { stdout } = await execFileAsync('adb', ['devices'])
    return stdout
      .split('\n')
      .slice(1)
      .filter((l) => l.includes('\tdevice'))
      .map((l) => ({ serial: l.split('\t')[0]!.trim() }))
  } catch {
    return []
  }
}
