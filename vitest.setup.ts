/**
 * Vitest globalSetup — runs once in the main process before any worker spawns.
 *
 * Responsibilities:
 *  1. Discover connected Android devices (from moblight.config.ts or `adb devices`).
 *  2. Assign each device a stable local gRPC port (7777, 7778, …).
 *  3. Start the AllocationServer so test workers can claim/release devices.
 *  4. Expose MOBLIGHT_POOL_PORT via process.env so workers inherit it.
 *
 * If only one device is present and no pool port is configured, the server
 * still starts so the fixture code stays uniform across single- and
 * multi-device runs.
 */

import { execFile } from 'child_process'
import { promisify } from 'util'
import { AllocationServer, POOL_SERVER_DEFAULT_PORT, DEVICE_BASE_PORT, PoolDevice } from './packages/client/src/pool'

const execFileAsync = promisify(execFile)

let server: AllocationServer | undefined

export async function setup(): Promise<void> {
  const devices = await resolveDevices()

  if (devices.length === 0) {
    // No devices found — let individual tests fail with a clear error from Device.connect().
    return
  }

  const listenPort = parseInt(process.env.MOBLIGHT_POOL_PORT ?? String(POOL_SERVER_DEFAULT_PORT), 10)

  server = new AllocationServer()
  await server.start(devices, listenPort)

  // Expose the port to workers. MOBLIGHT_WORKERS is intentionally not touched
  // here — it must be set before Vitest starts (done by `moblight run`) because
  // maxWorkers is resolved from vitest.config.ts before globalSetup runs.
  process.env.MOBLIGHT_POOL_PORT = String(listenPort)

  const names = devices.map(d => `${d.serial}:${d.port}${d.name ? ` (${d.name})` : ''}`).join(', ')
  console.log(`[moblight] pool ready — ${devices.length} device(s): ${names}`)
}

export async function teardown(): Promise<void> {
  await server?.stop()
}

// ── Device resolution ─────────────────────────────────────────────────────────

async function resolveDevices(): Promise<PoolDevice[]> {
  // Prefer explicit device list from moblight.config.ts.
  const configured = await loadConfigDevices()
  const list = configured.length > 0 ? configured : await detectAdbDevices()

  // Assign a unique local port to each device, starting at DEVICE_BASE_PORT.
  return list.map((d, i) => ({ ...d, port: DEVICE_BASE_PORT + i }))
}

async function loadConfigDevices(): Promise<Array<{ serial: string; name?: string }>> {
  try {
    // Dynamic import works because Vitest processes this file through its own
    // TS transformer — no separate compile step needed.
    const mod = await import('./moblight.config')
    const config = mod.default ?? mod
    return Array.isArray(config?.devices) ? config.devices : []
  } catch {
    return []
  }
}

async function detectAdbDevices(): Promise<Array<{ serial: string }>> {
  try {
    const { stdout } = await execFileAsync('adb', ['devices'])
    return stdout
      .split('\n')
      .slice(1)                               // skip "List of devices attached"
      .filter(line => line.includes('\tdevice'))
      .map(line => ({ serial: line.split('\t')[0].trim() }))
  } catch {
    return []
  }
}
