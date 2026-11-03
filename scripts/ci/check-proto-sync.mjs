// Fails when the daemon's copy of device.proto differs from proto/device.proto.
// Comments, whitespace and the `java_*` options (the daemon copy's own) are ignored.
//
//   node scripts/ci/check-proto-sync.mjs [source] [copy]

import { readFileSync } from 'fs'

const [SOURCE = 'proto/device.proto', COPY = 'packages/daemon/app/src/main/proto/device.proto'] = process.argv.slice(2)

/** The proto's statements, one per line, without comments and with whitespace collapsed. */
function normalize(proto) {
  return proto
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '')
    .replace(/^\s*option\s+java_\w+\s*=[^;]*;/gm, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*([{}();=,<>[\]])\s*/g, '$1')
    .replace(/([;{}])/g, '$1\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
}

const source = normalize(readFileSync(SOURCE, 'utf-8'))
const copy = normalize(readFileSync(COPY, 'utf-8'))

const first = source.findIndex((line, i) => line !== copy[i])
if (first === -1 && source.length === copy.length) {
  console.log(`${COPY} matches ${SOURCE}`)
} else {
  const at = first === -1 ? Math.min(source.length, copy.length) : first
  console.error(`${COPY} is out of sync with ${SOURCE}.`)
  console.error(`  First difference, statement ${at + 1}:`)
  console.error(`    ${SOURCE}: ${source[at] ?? '(end of file)'}`)
  console.error(`    ${COPY}: ${copy[at] ?? '(end of file)'}`)
  console.error(`  Copy the changes over (keep its java_* options), then run: pnpm proto:gen`)
  process.exit(1)
}
