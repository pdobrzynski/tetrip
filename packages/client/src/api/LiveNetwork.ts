import { execAdb } from '../transport/adb.js'
import { RestoreRegistry, replayRestoreFile } from '../platform/Restore.js'
import { CertificateAuthority } from './CertificateAuthority.js'
import { MockServer, NetworkEvent } from './MockServer.js'
import { pointProxyAt } from './deviceProxy.js'
import { ConnectionOwners } from './ConnectionOwners.js'

/**
 * The device's network traffic, live - for `moblight serve`. The mock server
 * runs in proxy mode with no routes: `inspect` hosts are decrypted and
 * forwarded to the real servers (their requests and responses are reported in
 * full), every other host is tunnelled through and reported by host only.
 * Until stop(), the device's HTTP proxy points here.
 */
export class LiveNetwork {
  private constructor(
    private readonly serial: string,
    private readonly devicePort: number,
    private readonly mock: MockServer,
    private readonly restore: RestoreRegistry
  ) {}

  static async start(opts: {
    serial: string
    devicePort: number
    inspect: string[]
    onExchange: (event: NetworkEvent) => void
  }): Promise<LiveNetwork> {
    const inspect = opts.inspect.map((h) => h.toLowerCase())
    // A proxy left behind by a serve or a test run that was killed.
    await replayRestoreFile(opts.serial)
    const mock = await MockServer.start({ hosts: [], inspect, ca: await CertificateAuthority.load() })
    mock.onExchange = opts.onExchange
    mock.identifyApps(
      new ConnectionOwners(
        async (script) => (await execAdb(['-s', opts.serial, 'shell', script])).stdout,
        opts.devicePort
      )
    )
    const restore = new RestoreRegistry(opts.serial)
    const live = new LiveNetwork(opts.serial, opts.devicePort, mock, restore)
    try {
      await execAdb(['-s', opts.serial, 'reverse', `tcp:${opts.devicePort}`, `tcp:${mock.port}`])
      await pointProxyAt(
        async (...args) => (await execAdb(['-s', opts.serial, 'shell', ...args])).stdout,
        restore,
        opts.devicePort
      )
    } catch (err) {
      await live.stop()
      throw err
    }
    return live
  }

  /** Hosts the device refused moblight's certificate for. */
  untrustedHosts(): string[] {
    return this.mock.untrustedHosts()
  }

  /** Puts the device's proxy back and closes the mock server. */
  async stop(): Promise<void> {
    await this.restore.runAll()
    await execAdb(['-s', this.serial, 'reverse', '--remove', `tcp:${this.devicePort}`]).catch(() => {})
    await this.mock.close()
  }
}
