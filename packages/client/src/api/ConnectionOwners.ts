/** A device-side socket connected to the proxy port: the app's end of a connection. */
export interface ProxySocket {
  /** The app's ephemeral port - identifies the socket while it lives. */
  port: number
  uid: number
}

const ESTABLISHED = '01'

/**
 * The sockets in `/proc/net/tcp` / `tcp6` output connected to `127.0.0.1:<proxyPort>`
 * - one per open proxy connection, with the uid of the app that opened it.
 */
export function parseProxySockets(procNetTcp: string, proxyPort: number): ProxySocket[] {
  const sockets: ProxySocket[] = []
  for (const line of procNetTcp.split('\n')) {
    const f = line.trim().split(/\s+/)
    if (f.length < 8 || f[3] !== ESTABLISHED) continue
    const local = f[1]!.split(':')
    const remote = f[2]!.split(':')
    if (local.length !== 2 || remote.length !== 2 || parseInt(remote[1]!, 16) !== proxyPort) continue
    const uid = Number(f[7])
    if (Number.isInteger(uid)) sockets.push({ port: parseInt(local[1]!, 16), uid })
  }
  return sockets
}

/** `cmd package list packages -U` output → uid → package (several share a uid with sharedUserId). */
export function parsePackageUids(output: string): Map<number, string> {
  const byUid = new Map<number, string[]>()
  for (const line of output.split('\n')) {
    const m = /^package:(\S+)\s+uid:(\d+)/.exec(line.trim())
    if (!m) continue
    const uid = Number(m[2])
    byUid.set(uid, [...(byUid.get(uid) ?? []), m[1]!])
  }
  return new Map([...byUid].map(([uid, pkgs]) => [uid, pkgs.sort().join(',')]))
}

/**
 * Which app opened each connection to the proxy. The device's HTTP proxy
 * cannot be set per app and `adb reverse` does not say whose connection it
 * carries, but the device's socket table does: the sockets to the proxy port
 * that appeared since the last look belong to the connections that arrived
 * meanwhile. Connections arriving together share one look (a batch); when the
 * new sockets belong to more than one app, their owner is unknown (null) -
 * never guessed.
 */
export class ConnectionOwners {
  /** Device-side ports already accounted for. */
  private known = new Set<number>()
  private packages = new Map<number, string>()
  /** The batch new connections join - closed once its look at the socket table starts. */
  private open: Promise<string | null> | null = null
  /** Looks run one after another, so each sees what arrived since the previous one. */
  private chain: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly shell: (script: string) => Promise<string>,
    private readonly proxyPort: number
  ) {}

  /**
   * The package that opened the connection that just arrived, or null when it
   * cannot be told. Call it as the connection arrives: the app's socket exists
   * on the device by then.
   */
  ownerOfNewConnection(): Promise<string | null> {
    if (!this.open) {
      const batch = this.chain.then(() => {
        this.open = null
        return this.lookUp()
      })
      this.chain = batch
      this.open = batch
    }
    return this.open
  }

  private async lookUp(): Promise<string | null> {
    try {
      const sockets = parseProxySockets(
        await this.shell('cat /proc/net/tcp /proc/net/tcp6 2>/dev/null'),
        this.proxyPort
      )
      const fresh = sockets.filter((s) => !this.known.has(s.port))
      this.known = new Set(sockets.map((s) => s.port))
      const uids = [...new Set(fresh.map((s) => s.uid))]
      return uids.length === 1 ? await this.packageOf(uids[0]!) : null
    } catch {
      return null
    }
  }

  private async packageOf(uid: number): Promise<string> {
    if (!this.packages.has(uid)) this.packages = parsePackageUids(await this.shell('cmd package list packages -U'))
    return this.packages.get(uid) ?? (uid === 1000 ? 'android' : `uid ${uid}`)
  }
}
