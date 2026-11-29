import { describe, it, expect } from 'vitest'
import * as path from 'path'
import { buildOutputFile, buildReporters, configEnv, selectDevices } from '../runOptions'

describe('selectDevices', () => {
  const configured = { devices: [{ serial: 'emulator-5554', name: 'sender' }] }

  it('uses the -s serials, trimmed, over the config', () => {
    expect(selectDevices({ serial: ' a, b ,,', device: true }, configured)).toEqual({
      devices: [{ serial: 'a' }, { serial: 'b' }],
    })
  })

  it('rejects -s without a serial', () => {
    expect(selectDevices({ serial: ' , ', device: true }, {})).toEqual({
      error: '-s needs at least one serial. To run without devices, use --no-device.',
    })
  })

  it('runs without devices on --no-device, even with devices configured', () => {
    expect(selectDevices({ device: false }, configured)).toEqual({ devices: [] })
  })

  it('rejects --no-device together with -s', () => {
    expect(selectDevices({ serial: 'a', device: false }, {})).toEqual({
      error: '--no-device and -s cannot be used together.',
    })
  })

  it("uses the config's devices, else detects them", () => {
    expect(selectDevices({ device: true }, configured)).toEqual({ devices: configured.devices })
    expect(selectDevices({ device: true }, { devices: [] })).toEqual({ detect: true })
    expect(selectDevices({ device: true }, {})).toEqual({ detect: true })
  })
})

describe('buildReporters', () => {
  it('adds the default console reporter when only file reporters are given', () => {
    expect(buildReporters(undefined)).toEqual(['default'])
    expect(buildReporters('junit')).toEqual(['default', 'junit'])
    expect(buildReporters(['json', 'html'])).toEqual(['default', 'json', 'html'])
  })

  it('keeps the list as given when it has a console reporter', () => {
    expect(buildReporters(['verbose', 'json'])).toEqual(['verbose', 'json'])
    expect(buildReporters('dot')).toEqual(['dot'])
  })
})

describe('buildOutputFile', () => {
  it('writes file reporters into outputDir', () => {
    expect(buildOutputFile(['default', 'junit', 'json'], { outputDir: 'out' })).toEqual({
      junit: path.join('out', 'results.xml'),
      json: path.join('out', 'results.json'),
    })
    expect(buildOutputFile(['html'], {})).toEqual({ html: path.join('./results', 'index.html') })
  })

  it('is undefined without file reporters', () => {
    expect(buildOutputFile(['default', 'verbose'], {})).toBeUndefined()
  })
})

describe('configEnv', () => {
  it('always sets the trace directory', () => {
    expect(configEnv({}, {})).toEqual({ TETRIP_TRACE_DIR: path.join('./results', 'traces') })
    expect(configEnv({ outputDir: 'out' }, {}).TETRIP_TRACE_DIR).toBe(path.join('out', 'traces'))
    expect(configEnv({ trace: { outputDir: 'tr' } }, {}).TETRIP_TRACE_DIR).toBe('tr')
  })

  it('passes the config to the workers as strings', () => {
    const env = configEnv(
      {
        trace: { mode: 'on', screenshots: 'on-action', verbose: false },
        retries: 0,
        api: { devicePort: 9000, extra: 'apiUrl', proxy: { hosts: ['api.example.com'] } },
        defaultTimeout: { actionTimeout: 7000, expectTimeout: 8000, visualTimeout: 9000 },
        visualTesting: { snapshotDir: 'snaps', threshold: 0 },
        keyboard: 'shown',
      },
      {}
    )
    expect(env).toMatchObject({
      TETRIP_TRACE_MODE: 'on',
      TETRIP_KEYBOARD: 'shown',
      TETRIP_SCREENSHOTS: 'on-action',
      TETRIP_VERBOSE: 'false',
      TETRIP_RETRIES: '0',
      TETRIP_API_PORT: '9000',
      TETRIP_API_EXTRA: 'apiUrl',
      TETRIP_API_PROXY: '{"hosts":["api.example.com"]}',
      TETRIP_ACTION_TIMEOUT: '7000',
      TETRIP_EXPECT_TIMEOUT: '8000',
      TETRIP_VISUAL_TIMEOUT: '9000',
      TETRIP_SNAPSHOT_DIR: 'snaps',
      TETRIP_VISUAL_THRESHOLD: '0',
    })
  })

  it('leaves the app and the FCM key to the environment when it sets them', () => {
    const config = { app: 'com.tetrip.testapp', push: { fcm: { serviceAccount: 'key.json' } } }
    expect(configEnv(config, {})).toMatchObject({
      TETRIP_APP: 'com.tetrip.testapp',
      TETRIP_FCM_SERVICE_ACCOUNT: path.resolve('key.json'),
    })
    const env = configEnv(config, { TETRIP_APP: 'com.other', TETRIP_FCM_SERVICE_ACCOUNT: '/ci/key.json' })
    expect(env.TETRIP_APP).toBeUndefined()
    expect(env.TETRIP_FCM_SERVICE_ACCOUNT).toBeUndefined()
  })
})
