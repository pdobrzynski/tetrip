import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import http from 'http'
import { mkdtempSync, readdirSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import type { AddressInfo } from 'net'
import { startVitest } from 'vitest/node'
import AdmZip from 'adm-zip'
import { AllocationServer, NO_DEVICES_ERROR } from '../pool/AllocationServer.js'

type Result = { state?: string; error?: string; note?: string; skipReason?: string }

// Runs the suites in ./no-device with a pool that has no devices, as `moblight run` does when none is
// connected - once as is, once with --no-device.
describe('tests without a device', () => {
  const pool = new AllocationServer()
  let api: http.Server
  let traceDir: string
  let results: Map<string, Result>
  let noDeviceResults: Map<string, Result>

  async function runSuites(env: Record<string, string>): Promise<Map<string, Result>> {
    const saved = { ...process.env }
    Object.assign(process.env, env)
    try {
      const vitest = await startVitest(
        'test',
        [],
        {
          watch: false,
          reporters: [{}],
          silent: true,
          root: resolve(import.meta.dirname, 'no-device'),
          include: ['*.suite.ts'],
        },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { configFile: false } as any
      )
      const found = new Map<string, Result>()
      for (const file of vitest.state.getFiles()) {
        for (const task of file.tasks) {
          const { state, errors, note } = (task.result ?? {}) as Result & { errors?: Array<{ message: string }> }
          found.set(task.name, {
            state,
            error: errors?.[0]?.message,
            note,
            skipReason: (task.meta as { skipReason?: string }).skipReason,
          })
        }
      }
      await vitest.close()
      return found
    } finally {
      process.env = saved
    }
  }

  beforeAll(async () => {
    api = http.createServer((_req, res) => res.writeHead(200, { 'content-type': 'application/json' }).end('[]'))
    await new Promise<void>((r) => api.listen(0, '127.0.0.1', r))
    await pool.start([], 0)
    traceDir = mkdtempSync(join(tmpdir(), 'moblight-no-device-'))

    const env = {
      MOBLIGHT_POOL_PORT: String(pool.port),
      MOBLIGHT_TRACE_DIR: traceDir,
      NO_DEVICE_API_URL: `http://127.0.0.1:${(api.address() as AddressInfo).port}`,
    }
    results = await runSuites(env)
    noDeviceResults = await runSuites({
      ...env,
      MOBLIGHT_TRACE_DIR: join(traceDir, 'no-device'),
      MOBLIGHT_NO_DEVICE: '1',
    })
  }, 120_000)

  afterAll(async () => {
    await pool.stop()
    await new Promise<void>((r) => api.close(() => r()))
    rmSync(traceDir, { recursive: true, force: true })
  })

  it('runs API-only tests, also with a file-scope device', () => {
    for (const run of [results, noDeviceResults]) {
      expect(run.get('sends a request without a device')).toMatchObject({ state: 'pass', error: undefined })
      expect(run.get('uses no fixture')?.state).toBe('pass')
      expect(run.get('api only')?.state).toBe('pass')
    }
  })

  it('fails only the tests that use a device', () => {
    expect(results.get('needs a device')).toMatchObject({ state: 'fail', error: NO_DEVICES_ERROR })
    expect(results.get('needs a file-scope device')).toMatchObject({ state: 'fail', error: NO_DEVICES_ERROR })
    expect(results.get('needs two devices')?.state).toBe('fail')
  })

  it('skips them with --no-device, before asking the pool for a device', () => {
    const reason = 'needs a device (moblight run --no-device)'
    const skipped = { state: 'skip', error: undefined, note: reason, skipReason: reason }
    expect(noDeviceResults.get('needs a device')).toEqual(skipped)
    expect(noDeviceResults.get('needs a file-scope device')).toEqual(skipped)
    expect(noDeviceResults.get('needs two devices')).toEqual(skipped)
  })

  it("records a device-less test's requests in its own trace", () => {
    const zips = readdirSync(traceDir).filter((f) => f.endsWith('.zip'))
    const zip = zips.find((f) => f.includes('sends_a_request_without_a_device'))
    expect(zip).toBeDefined()
    const trace = JSON.parse(new AdmZip(join(traceDir, zip!)).readAsText('trace.json')) as Array<{
      kind: string
      traffic?: string
      path?: string
      status?: string
    }>
    expect(trace[0]).toMatchObject({ kind: 'meta', status: 'pass' })
    expect(trace.filter((e) => e.kind === 'network')).toEqual([
      expect.objectContaining({ traffic: 'test', path: '/items' }),
    ])
    // A test that sent no request and used no device leaves no trace.
    expect(zips.some((f) => f.includes('uses_no_fixture'))).toBe(false)
  })
})
