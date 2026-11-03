import {
  NetworkProfile,
  consoleNetworkCommands,
  networkShape,
  parseActiveNetwork,
  settingValue,
} from '../platform/system.js'
import { DeviceContext, emulatorConsole, pollShell, requireFeature, supports } from './context.js'
import type { ApiMocking } from './ApiMocking.js'

/** How long goOffline() / goOnline() wait for the device's network to change. */
export const NETWORK_TIMEOUT_MS = 15_000

export type NetworkShape = NetworkProfile | { downKbps?: number; upKbps?: number; latencyMs?: number }

/** Offline mode and network throttling, applied to the device and to the mock server alike. */
export class Network {
  constructor(
    private readonly ctx: DeviceContext,
    private readonly api: ApiMocking
  ) {}

  async goOffline(stack: string, timeout: number): Promise<void> {
    requireFeature(this.ctx, 'network.offline', 'goOffline()', 'a USB (or local emulator) connection', stack)
    const { tunnel } = this.ctx
    const startedAt = Date.now()
    const [wifi, data] = await Promise.all([
      tunnel.shell('settings', 'get', 'global', 'wifi_on'),
      tunnel.shell('settings', 'get', 'global', 'mobile_data'),
    ])
    await this.ctx.restore.register({
      key: 'network',
      undo: [
        { shell: ['svc', 'wifi', settingValue(wifi) === '0' ? 'disable' : 'enable'] },
        { shell: ['svc', 'data', settingValue(data) === '0' ? 'disable' : 'enable'] },
      ],
    })
    this.api.setConditions({ offline: true })
    await tunnel.shellScript('svc wifi disable; svc data disable')
    await pollShell(
      this.ctx,
      'dumpsys connectivity | grep -m1 "Active default network"',
      (out) => parseActiveNetwork(out) === null,
      timeout,
      `goOffline(): the device still had a network after ${timeout}ms`,
      stack
    )
    this.ctx.emitSystem('goOffline', undefined, startedAt)
  }

  async goOnline(stack: string, timeout: number): Promise<void> {
    const startedAt = Date.now()
    this.api.setConditions({ offline: false })
    await this.ctx.tunnel.shellScript('svc wifi enable; svc data enable')
    await pollShell(
      this.ctx,
      'dumpsys connectivity | grep -m1 "Active default network"',
      (out) => parseActiveNetwork(out) !== null,
      timeout,
      `goOnline(): the device had no network after ${timeout}ms`,
      stack
    )
    this.ctx.emitSystem('goOnline', undefined, startedAt)
  }

  async setNetworkProfile(stack: string, profile: NetworkShape): Promise<void> {
    const shape = networkShape(profile)
    const throttle = supports(this.ctx.info, 'network.throttle')
    if (!throttle && !this.api.isEnabled) {
      requireFeature(
        this.ctx,
        'network.throttle',
        'setNetworkProfile()',
        'the Android Emulator console (or mock server traffic, see device.route())',
        stack
      )
    }
    const startedAt = Date.now()
    if (throttle) {
      await this.ctx.restore.register({
        key: 'network profile',
        undo: [{ console: 'network speed full' }, { console: 'network delay none' }],
      })
      await emulatorConsole(this.ctx).run(...consoleNetworkCommands(shape))
    }
    this.api.setConditions({
      latencyMs: Math.round((shape.minLatencyMs + shape.maxLatencyMs) / 2),
      downKbps: shape.downKbps,
    })
    this.ctx.emitSystem('setNetworkProfile', typeof profile === 'string' ? profile : JSON.stringify(profile), startedAt)
  }
}
