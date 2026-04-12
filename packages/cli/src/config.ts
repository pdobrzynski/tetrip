import type { MoblightConfig } from '@moblight/client'
import path from 'path'
import fs from 'fs'

const CONFIG_FILENAMES = [
  'moblight.config.ts',
  'moblight.config.js',
  'moblight.config.mjs',
]

/**
 * Load `moblight.config.ts` (or .js/.mjs) from the current working directory.
 * Returns an empty config object if no file is found — all fields are optional.
 */
export async function loadConfig(): Promise<MoblightConfig> {
  const cwd = process.cwd()

  for (const filename of CONFIG_FILENAMES) {
    const filepath = path.join(cwd, filename)
    if (!fs.existsSync(filepath)) continue

    try {
      if (filename.endsWith('.ts')) {
        // jiti executes TypeScript directly without a separate compile step
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const jiti = require('jiti')(__filename, { interopDefault: true })
        const mod = jiti(filepath)
        return (mod?.default ?? mod) as MoblightConfig
      } else {
        // Plain JS / MJS — require works fine
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const mod = require(filepath)
        return (mod?.default ?? mod) as MoblightConfig
      }
    } catch (err) {
      console.warn(`Warning: failed to load ${filename}:`, (err as Error).message)
    }
  }

  return {}
}
