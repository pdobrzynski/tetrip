// Settings read from the environment.

/**
 * A non-negative number from environment variable `name`, or `fallback` when
 * it is unset or empty. Anything else throws: a typo would otherwise become
 * NaN and make every wait time out at once.
 */
export function envNumber(name: string, fallback: number): number {
  const raw = process.env[name]
  if (raw === undefined || raw.trim() === '') return fallback
  const value = Number(raw)
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`[moblight] ${name} must be a non-negative number, got '${raw}'`)
  }
  return value
}

/** Colour in error messages only on a terminal (or with FORCE_COLOR), never with NO_COLOR - CI logs stay readable. */
const COLOR = !process.env.NO_COLOR && (Boolean(process.env.FORCE_COLOR) || process.stdout.isTTY === true)

export function green(text: string): string {
  return COLOR ? `\x1b[32m${text}\x1b[0m` : text
}

export function red(text: string): string {
  return COLOR ? `\x1b[31m${text}\x1b[0m` : text
}
