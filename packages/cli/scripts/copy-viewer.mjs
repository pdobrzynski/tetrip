// Copies the built viewer SPA from `packages/viewer/dist` into
// `packages/cli/viewer-dist`, so the CLI tarball can ship a self-contained
// `tetrip serve` and `tetrip show-trace`.
//
// Run automatically as part of `pnpm --filter tetrip build`.
//
// Requires the viewer to have been built first (`pnpm --filter @tetrip/viewer build`).
// The root `pnpm build` script sequences these for you.

import { existsSync, rmSync, cpSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const src = resolve(here, '../../viewer/dist')
const dst = resolve(here, '../viewer-dist')

if (!existsSync(src)) {
  console.error(
    `[tetrip] viewer dist not found at ${src}\n` + `Run 'pnpm --filter @tetrip/viewer build' first.`,
  )
  process.exit(1)
}

if (existsSync(dst)) rmSync(dst, { recursive: true, force: true })
cpSync(src, dst, { recursive: true })
console.log(`[tetrip] copied viewer → ${dst}`)
