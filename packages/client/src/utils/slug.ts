/**
 * A file-name-safe form of `s` (letters, digits, `_`). Trace zips are named
 * with it, and `moblight show-trace` looks them up the same way.
 */
export function slug(s: string): string {
  return s
    .replace(/[^a-z0-9]+/gi, '_')
    .replace(/^_|_$/g, '')
    .toLowerCase()
}
