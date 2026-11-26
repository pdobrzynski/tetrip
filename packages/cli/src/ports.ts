import { execAdb } from './adb'

/** One line of `adb forward --list`: `<serial> tcp:<local> tcp:<remote>`. */
export type Forward = { serial: string; local: number; remote: number }

export function parseForwards(stdout: string): Forward[] {
  const forwards: Forward[] = []
  for (const line of stdout.split('\n')) {
    const [serial, local, remote] = line.trim().split(/\s+/)
    const l = /^tcp:(\d+)$/.exec(local ?? '')
    const r = /^tcp:(\d+)$/.exec(remote ?? '')
    if (serial && l && r) forwards.push({ serial, local: Number(l[1]), remote: Number(r[1]) })
  }
  return forwards
}

export async function listForwards(): Promise<Forward[]> {
  try {
    return parseForwards((await execAdb(['forward', '--list'])).stdout)
  } catch {
    return []
  }
}

/**
 * The local port each of `serials` reaches its daemon (`devicePort`) on. A
 * device already forwarded keeps its port; the others get `base + position`,
 * or the next port up when that one is forwarded to another device - so
 * `tetrip connect -s <serial>` never takes over another device's forward.
 */
export function assignPorts(serials: string[], base: number, devicePort: number, forwards: Forward[]): number[] {
  const ports: Array<number | undefined> = serials.map(
    (serial) => forwards.find((f) => f.serial === serial && f.remote === devicePort)?.local
  )
  const used = new Set<number>([...forwards.map((f) => f.local), ...ports.filter((p) => p !== undefined)])
  return ports.map((port, i) => {
    if (port !== undefined) return port
    let candidate = base + i
    while (used.has(candidate)) candidate++
    used.add(candidate)
    return candidate
  })
}

/** assignPorts() against the forwards adb has now. */
export async function localPortsFor(serials: string[], base: number): Promise<number[]> {
  if (serials.length === 0) return []
  const { DEVICE_BASE_PORT } = await import('@tetrip/client/pool')
  return assignPorts(serials, base, DEVICE_BASE_PORT, await listForwards())
}
