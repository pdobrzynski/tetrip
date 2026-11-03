import type { TetripConfig } from '@tetrip/client'
import path from 'path'
import fs from 'fs'

const CONFIG_FILENAMES = ['tetrip.config.ts', 'tetrip.config.js', 'tetrip.config.mjs']

/**
 * Load `tetrip.config.ts` (or .js/.mjs) from the current working directory.
 * Returns an empty config object if no file is found - all fields are optional.
 */
export async function loadConfig(): Promise<TetripConfig> {
  const cwd = process.cwd()

  for (const filename of CONFIG_FILENAMES) {
    const filepath = path.join(cwd, filename)
    if (!fs.existsSync(filepath)) continue

    try {
      if (filename.endsWith('.ts')) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const jiti = require('jiti')(__filename, { interopDefault: true })
        const mod = jiti(filepath)
        return (mod?.default ?? mod) as TetripConfig
      } else {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const mod = require(filepath)
        return (mod?.default ?? mod) as TetripConfig
      }
    } catch (err) {
      console.warn(`Warning: failed to load ${filename}:`, (err as Error).message)
    }
  }

  return {}
}
