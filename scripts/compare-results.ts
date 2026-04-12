/**
 * Compare test durations between the last run and the stored baseline.
 *
 * Usage:
 *   npx tsx scripts/compare-results.ts
 *
 * Reads:
 *   test-results/current.json   — written by vitest on every run
 *   test-results/baseline.json  — promoted manually via `pnpm test:baseline`
 *
 * Exit code: 0 always — this is informational, not a hard gate.
 */

import fs from 'fs'
import path from 'path'

// ── Types (Vitest JSON reporter shape) ───────────────────────────────────────

interface TestResult {
  fullName: string
  status: 'passed' | 'failed' | 'skipped'
  duration: number  // ms
}

interface SuiteResult {
  testFilePath: string
  assertionResults: TestResult[]
}

interface ReportFile {
  success: boolean
  numTotalTests: number
  numPassedTests: number
  numFailedTests: number
  startTime: number
  testResults: SuiteResult[]
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function load(filePath: string): ReportFile | null {
  if (!fs.existsSync(filePath)) return null
  return JSON.parse(fs.readFileSync(filePath, 'utf8'))
}

function flattenTests(report: ReportFile): Map<string, TestResult> {
  const map = new Map<string, TestResult>()
  for (const suite of report.testResults) {
    for (const t of suite.assertionResults) {
      map.set(t.fullName, t)
    }
  }
  return map
}

function fmt(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${ms}ms`
}

function sign(n: number): string {
  return n >= 0 ? `+${fmt(n)}` : `-${fmt(Math.abs(n))}`
}

// Anything inside this band is noise — E2E tests vary naturally.
const NOISE_BAND_MS = 300

// ── Main ─────────────────────────────────────────────────────────────────────

const currentPath  = path.resolve('test-results', 'current.json')
const baselinePath = path.resolve('test-results', 'baseline.json')

const current  = load(currentPath)
const baseline = load(baselinePath)

if (!current) {
  console.error('No test-results/current.json found. Run tests first.')
  process.exit(1)
}

// ── Print current run summary ─────────────────────────────────────────────

const totalMs = current.testResults.reduce((sum, s) => {
  const last = s.assertionResults.at(-1)
  const first = s.assertionResults.at(0)
  return sum + (last && first ? (last.duration ?? 0) : 0)
}, 0)

const suiteMs = current.testResults.reduce((sum, s) => {
  return sum + s.assertionResults.reduce((a, t) => a + (t.duration ?? 0), 0)
}, 0)

console.log('\n── Current run ──────────────────────────────────────────────')
console.log(`  Tests : ${current.numPassedTests} passed, ${current.numFailedTests} failed`)
console.log(`  Total : ${fmt(suiteMs)}`)

if (!baseline) {
  console.log('\n  No baseline yet. Run `pnpm test:baseline` to set one.')
  console.log('─────────────────────────────────────────────────────────────\n')
  process.exit(0)
}

// ── Per-test comparison ───────────────────────────────────────────────────

const curr = flattenTests(current)
const base = flattenTests(baseline)

let faster = 0, slower = 0, unchanged = 0, newTests = 0, removed = 0

const rows: Array<{ label: string; curr: string; delta: string; flag: string }> = []

for (const [name, ct] of curr) {
  const bt = base.get(name)
  if (!bt) {
    newTests++
    rows.push({ label: name, curr: fmt(ct.duration ?? 0), delta: '(new)', flag: '' })
    continue
  }
  const delta = (ct.duration ?? 0) - (bt.duration ?? 0)
  if (Math.abs(delta) <= NOISE_BAND_MS) {
    unchanged++
    rows.push({ label: name, curr: fmt(ct.duration ?? 0), delta: sign(delta), flag: '' })
  } else if (delta > 0) {
    slower++
    rows.push({ label: name, curr: fmt(ct.duration ?? 0), delta: sign(delta), flag: ' ⚠ SLOWER' })
  } else {
    faster++
    rows.push({ label: name, curr: fmt(ct.duration ?? 0), delta: sign(delta), flag: ' ✓ FASTER' })
  }
}

for (const name of base.keys()) {
  if (!curr.has(name)) {
    removed++
    rows.push({ label: name, curr: '(removed)', delta: '—', flag: '' })
  }
}

// pad columns
const maxLabel = Math.max(...rows.map(r => r.label.length), 10)
const maxCurr  = Math.max(...rows.map(r => r.curr.length), 7)
const maxDelta = Math.max(...rows.map(r => r.delta.length), 5)

console.log('\n── Per-test comparison ──────────────────────────────────────')
console.log(
  `  ${'Test'.padEnd(maxLabel)}  ${'Duration'.padEnd(maxCurr)}  ${'Delta'.padEnd(maxDelta)}`
)
console.log(`  ${'─'.repeat(maxLabel + maxCurr + maxDelta + 4)}`)
for (const r of rows) {
  console.log(
    `  ${r.label.padEnd(maxLabel)}  ${r.curr.padEnd(maxCurr)}  ${r.delta.padEnd(maxDelta)}${r.flag}`
  )
}

// ── Suite-level total delta ───────────────────────────────────────────────

const baseMs = [...base.values()].reduce((a, t) => a + (t.duration ?? 0), 0)
const totalDelta = suiteMs - baseMs
console.log(`\n  Suite total: ${fmt(suiteMs)} (baseline ${fmt(baseMs)}, ${sign(totalDelta)})`)

console.log('\n── Summary ──────────────────────────────────────────────────')
if (faster)    console.log(`  ✓ ${faster} faster   (>${NOISE_BAND_MS}ms)`)
if (slower)    console.log(`  ⚠ ${slower} slower   (>${NOISE_BAND_MS}ms)`)
if (unchanged) console.log(`  · ${unchanged} unchanged (±${NOISE_BAND_MS}ms)`)
if (newTests)  console.log(`  + ${newTests} new`)
if (removed)   console.log(`  - ${removed} removed`)
console.log('─────────────────────────────────────────────────────────────\n')
