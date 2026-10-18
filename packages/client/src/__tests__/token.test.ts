import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'

vi.mock('../transport/adb.js', () => ({
  execAdb: vi.fn().mockResolvedValue({
    stdout: 'emulator-5554 tcp:7777 tcp:7777\n192.168.0.5:5555 tcp:7778 tcp:7777\n',
    stderr: '',
  }),
}))

const { writeToken, removeToken, tokenFor } = await import('../transport/token.js')

describe('session tokens', () => {
  let home: string
  const saved = {
    HOME: process.env.HOME,
    USERPROFILE: process.env.USERPROFILE,
    MOBLIGHT_TOKEN: process.env.MOBLIGHT_TOKEN,
  }

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'moblight-token-'))
    process.env.HOME = home
    process.env.USERPROFILE = home
    delete process.env.MOBLIGHT_TOKEN
  })

  afterEach(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
    fs.rmSync(home, { recursive: true, force: true })
  })

  it('reads the token stored for a serial', async () => {
    writeToken('emulator-5554', 'abc')
    expect(await tokenFor(7777, 'emulator-5554')).toBe('abc')
  })

  it('finds the device behind a port when no serial is given', async () => {
    writeToken('emulator-5554', 'first')
    writeToken('192.168.0.5:5555', 'second')
    expect(await tokenFor(7777)).toBe('first')
    expect(await tokenFor(7778)).toBe('second')
  })

  it('has no token for a device that was never connected, or after disconnect', async () => {
    expect(await tokenFor(7777, 'emulator-5554')).toBeUndefined()
    writeToken('emulator-5554', 'abc')
    removeToken('emulator-5554')
    expect(await tokenFor(7777, 'emulator-5554')).toBeUndefined()
  })

  it('prefers MOBLIGHT_TOKEN', async () => {
    writeToken('emulator-5554', 'abc')
    process.env.MOBLIGHT_TOKEN = 'from-env'
    expect(await tokenFor(7777, 'emulator-5554')).toBe('from-env')
  })
})
