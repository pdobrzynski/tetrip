import { describe, it, expect, vi, beforeEach } from 'vitest'

const calls: string[][] = []
let deviceFile = ''

vi.mock('../transport/adb.js', () => ({
  execAdb: vi.fn(async (args: string[]) => {
    calls.push(args)
    const script = args[3] ?? ''
    if (args[2] === 'shell' && script.startsWith('cat ')) return { stdout: deviceFile, stderr: '' }
    if (args[2] === 'shell' && script.startsWith('rm -f')) deviceFile = ''
    // `mkdir -p … && printf %s '<json>' > file` - keep the quoted JSON as the file's content.
    if (args[2] === 'shell' && script.startsWith('mkdir -p')) {
      deviceFile = script.slice(script.indexOf("'") + 1, script.lastIndexOf("'")).replace(/'\\''/g, "'")
    }
    if (args[2] === 'shell' && script === 'fail') throw new Error('boom')
    return { stdout: '', stderr: '' }
  }),
}))

const { RestoreRegistry, replayRestoreFile } = await import('../platform/Restore.js')

const shellCalls = () => calls.filter((c) => c[2] === 'shell' && !/^(cat|rm|mkdir) /.test(c[3] ?? '')).map((c) => c[3])

describe('RestoreRegistry', () => {
  beforeEach(() => {
    calls.length = 0
    deviceFile = ''
  })

  it('undoes changes newest first and keeps the first registration of a key', async () => {
    const r = new RestoreRegistry('emulator-5554')
    await r.register({ key: 'dark mode', undo: [{ shell: ['cmd', 'uimode', 'night', 'no'] }] })
    await r.register({ key: 'font scale', undo: [{ shell: ['settings', 'put', 'system', 'font_scale', '1.0'] }] })
    await r.register({ key: 'dark mode', undo: [{ shell: ['cmd', 'uimode', 'night', 'yes'] }] })

    expect(JSON.parse(deviceFile)).toHaveLength(2)
    expect(await r.runAll()).toEqual([])
    expect(shellCalls()).toEqual(['settings put system font_scale 1.0', 'cmd uimode night no'])
    expect(deviceFile).toBe('')
  })

  it('reports undo failures instead of throwing, and still clears the list', async () => {
    const r = new RestoreRegistry('emulator-5554')
    await r.register({ key: 'broken', undo: [{ shell: ['fail'] }] })
    const failed = await r.runAll()
    expect(failed).toEqual([{ key: 'broken', error: 'boom' }])
    expect(await r.runAll()).toEqual([])
  })

  it('forgets an entry the caller undid itself', async () => {
    const r = new RestoreRegistry('emulator-5554')
    await r.register({ key: 'reverse', undo: [{ adb: ['reverse', '--remove', 'tcp:8765'] }] })
    await r.forget('reverse')
    await r.runAll()
    expect(calls.some((c) => c.includes('reverse'))).toBe(false)
  })
})

describe('replayRestoreFile', () => {
  beforeEach(() => {
    calls.length = 0
    deviceFile = ''
  })

  it('undoes what a crashed run left on the device', async () => {
    const r = new RestoreRegistry('emulator-5554')
    await r.register({ key: 'dark mode', undo: [{ shell: ['cmd', 'uimode', 'night', 'no'] }] })
    calls.length = 0

    expect(await replayRestoreFile('emulator-5554')).toEqual(['dark mode'])
    expect(shellCalls()).toEqual(['cmd uimode night no'])
    expect(deviceFile).toBe('')
  })

  it('does nothing when no file is left', async () => {
    expect(await replayRestoreFile('emulator-5554')).toEqual([])
  })
})
