export type Orientation = 'portrait' | 'landscape' | 'reverse-portrait' | 'reverse-landscape'

/** Surface rotation (`Surface.ROTATION_*`) for each orientation of a phone. */
export const ROTATION: Record<Orientation, number> = {
  portrait: 0,
  landscape: 1,
  'reverse-portrait': 2,
  'reverse-landscape': 3,
}

/** `cmd uimode night` prints `Night mode: yes|no|auto|custom`. */
export function parseNightMode(output: string): string | null {
  return /Night mode: (\w+)/.exec(output)?.[1] ?? null
}

/** `Awake` / `Asleep` / `Dozing` from `dumpsys power`. */
export function parseWakefulness(output: string): string | null {
  return /mWakefulness=(\w+)/.exec(output)?.[1] ?? null
}

/** State of the topmost activity (`RESUMED`, `PAUSING`, `STOPPED`, …) - the first `state=` in `dumpsys activity activities`. */
export function parseTopActivityState(output: string): string | null {
  return / state=([A-Z_]+)/.exec(output)?.[1] ?? null
}

/**
 * Whether the lock screen is up - showing, or still going away - from the
 * KeyguardController section of `dumpsys activity activities`. Null when the
 * device does not report it.
 */
export function parseKeyguardShowing(output: string): boolean | null {
  const showing = /mKeyguardShowing=(\w+)/.exec(output)?.[1]
  if (showing === undefined) return null
  return showing === 'true' || /mKeyguardGoingAway=true/.test(output)
}

/** Telephony call state from `dumpsys telephony.registry`: 0 idle, 1 ringing, 2 off-hook (answered). */
export function parseCallState(output: string): number | null {
  const m = /mCallState=(\d)/.exec(output)
  return m ? parseInt(m[1]!, 10) : null
}

/** The default network's id from `dumpsys connectivity`, or null when there is none (offline). */
export function parseActiveNetwork(output: string): string | null {
  const v = /Active default network: (\S+)/.exec(output)?.[1]
  return v && v !== 'none' ? v : null
}

/**
 * Network profiles for `setNetworkProfile()`: bandwidth (kbit/s, 0 = unlimited)
 * and latency range (ms). Speeds are the Android Emulator's own presets.
 */
export interface NetworkShape {
  downKbps: number
  upKbps: number
  minLatencyMs: number
  maxLatencyMs: number
}

export type NetworkProfile = 'gsm' | 'edge' | 'umts' | 'hsdpa' | 'lte' | 'full'

const NETWORK_PROFILES: Record<NetworkProfile, NetworkShape> = {
  gsm: { downKbps: 14.4, upKbps: 14.4, minLatencyMs: 150, maxLatencyMs: 550 },
  edge: { downKbps: 473.6, upKbps: 473.6, minLatencyMs: 80, maxLatencyMs: 400 },
  umts: { downKbps: 384, upKbps: 384, minLatencyMs: 35, maxLatencyMs: 200 },
  hsdpa: { downKbps: 13980, upKbps: 5760, minLatencyMs: 35, maxLatencyMs: 200 },
  lte: { downKbps: 173000, upKbps: 58000, minLatencyMs: 20, maxLatencyMs: 60 },
  full: { downKbps: 0, upKbps: 0, minLatencyMs: 0, maxLatencyMs: 0 },
}

/** Resolves a profile name or custom `{ downKbps, upKbps, latencyMs }` to a shape. */
export function networkShape(
  profile: NetworkProfile | { downKbps?: number; upKbps?: number; latencyMs?: number }
): NetworkShape {
  if (typeof profile === 'string') {
    const shape = NETWORK_PROFILES[profile]
    if (!shape)
      throw new Error(`Unknown network profile '${profile}'. Use one of: ${Object.keys(NETWORK_PROFILES).join(', ')}`)
    return shape
  }
  const latency = profile.latencyMs ?? 0
  return { downKbps: profile.downKbps ?? 0, upKbps: profile.upKbps ?? 0, minLatencyMs: latency, maxLatencyMs: latency }
}

/** Emulator console commands that apply a shape (`network speed <up>:<down>`, `network delay <min>:<max>`). */
export function consoleNetworkCommands(shape: NetworkShape): string[] {
  const speed =
    shape.downKbps === 0 && shape.upKbps === 0 ? 'full' : `${shape.upKbps || 'full'}:${shape.downKbps || 'full'}`
  const delay = shape.maxLatencyMs === 0 ? 'none' : `${shape.minLatencyMs}:${shape.maxLatencyMs}`
  return [`network speed ${speed}`, `network delay ${delay}`]
}

/**
 * A `settings get` value as the shell prints it: `null` (with a newline) when
 * unset. Returns null for unset so the undo can delete the setting again.
 */
export function settingValue(output: string): string | null {
  const v = output.trim()
  return v === '' || v === 'null' ? null : v
}

/**
 * An app's own languages from `cmd locale get-app-locales` (`… are [en-US,pl-PL]`),
 * as the comma-separated list `set-app-locales --locales` takes; '' when it
 * follows the system language; null when the output is not understood.
 */
export function parseAppLocales(output: string): string | null {
  const m = /are \[([^\]]*)\]/.exec(output)
  return m ? m[1]!.replace(/\s+/g, '') : null
}

/**
 * Whether `/proc/net/tcp` and `/proc/net/tcp6` (as `output`) list a socket
 * listening on `port`; null when they list nothing at all (unreadable).
 */
export function parseListening(output: string, port: number): boolean | null {
  const hexPort = port.toString(16).toUpperCase().padStart(4, '0')
  let sockets = 0
  for (const line of output.split('\n')) {
    const [, local, , state] = line.trim().split(/\s+/)
    if (!local?.includes(':') || !state) continue
    sockets++
    // State 0A is TCP_LISTEN.
    if (local.toUpperCase().endsWith(`:${hexPort}`) && state.toUpperCase() === '0A') return true
  }
  return sockets > 0 ? false : null
}
