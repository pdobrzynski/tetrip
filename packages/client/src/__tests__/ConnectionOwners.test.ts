import { describe, it, expect } from 'vitest'
import { ConnectionOwners, parsePackageUids, parseProxySockets } from '../api/ConnectionOwners.js'

const HEADER = '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode'
/** A /proc/net/tcp row: 127.0.0.1:<local> → 127.0.0.1:<remote>, state, uid. */
const row = (local: number, remote: number, uid: number, st = '01') =>
  `   0: 0100007F:${local.toString(16).toUpperCase()} 0100007F:${remote.toString(16).toUpperCase()} ${st} 00000000:00000000 00:00000000 00000000 ${uid}        0 1 1 0 20 4 30 10 -1`
const row6 = (local: number, remote: number, uid: number) =>
  `   0: 0000000000000000FFFF00000100007F:${local.toString(16).toUpperCase()} 0000000000000000FFFF00000100007F:${remote.toString(16).toUpperCase()} 01 00000000:00000000 00:00000000 00000000 ${uid}        0 1 1 0`
const PACKAGES =
  'package:com.tetrip.testapp uid:10403\npackage:com.instagram.android uid:10312\npackage:a.shared uid:10500\npackage:b.shared uid:10500'

/** A fake device: the socket tables it returns, one per look. */
function device(...tables: string[][]) {
  let looks = 0
  const shell = async (script: string) => {
    if (script.startsWith('cmd package')) return PACKAGES
    return [HEADER, ...(tables[Math.min(looks++, tables.length - 1)] ?? [])].join('\n')
  }
  return { owners: new ConnectionOwners(shell, 8765), looks: () => looks }
}

describe('socket table parsing', () => {
  it('keeps established sockets to the proxy port, from tcp and tcp6', () => {
    const table = [
      HEADER,
      row(56724, 8765, 10312),
      row(40000, 443, 10403),
      row(8765, 56724, 2000),
      row(41000, 8765, 10403, '06'),
      row6(42000, 8765, 10403),
    ].join('\n')
    expect(parseProxySockets(table, 8765)).toEqual([
      { port: 56724, uid: 10312 },
      { port: 42000, uid: 10403 },
    ])
  })

  it('maps uids to packages, joining packages that share one', () => {
    const byUid = parsePackageUids(PACKAGES)
    expect(byUid.get(10403)).toBe('com.tetrip.testapp')
    expect(byUid.get(10500)).toBe('a.shared,b.shared')
  })
})

describe('ConnectionOwners', () => {
  it('names the app whose socket appeared with the connection', async () => {
    const { owners } = device([row(50001, 8765, 10403)], [row(50001, 8765, 10403), row(50002, 8765, 10312)])
    expect(await owners.ownerOfNewConnection()).toBe('com.tetrip.testapp')
    expect(await owners.ownerOfNewConnection()).toBe('com.instagram.android')
  })

  it('gives connections arriving together one look, and their common owner', async () => {
    const { owners, looks } = device([row(50001, 8765, 10403), row(50002, 8765, 10403)])
    const [a, b] = await Promise.all([owners.ownerOfNewConnection(), owners.ownerOfNewConnection()])
    expect([a, b]).toEqual(['com.tetrip.testapp', 'com.tetrip.testapp'])
    expect(looks()).toBe(1)
  })

  it('does not guess when new sockets belong to different apps', async () => {
    const { owners } = device([row(50001, 8765, 10403), row(50002, 8765, 10312)])
    expect(await owners.ownerOfNewConnection()).toBeNull()
  })

  it('reports an unknown uid by number', async () => {
    const { owners } = device([row(50001, 8765, 99999)])
    expect(await owners.ownerOfNewConnection()).toBe('uid 99999')
  })
})
