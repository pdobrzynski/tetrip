/**
 * Promote the current test run to the baseline.
 *
 * Usage:
 *   npx tsx scripts/update-baseline.ts
 *
 * Run this after a task when you're happy with the test durations.
 * The baseline is committed to git so regressions are caught across PRs.
 */

import fs from 'fs'
import path from 'path'

const currentPath  = path.resolve('test-results', 'current.json')
const baselinePath = path.resolve('test-results', 'baseline.json')

if (!fs.existsSync(currentPath)) {
  console.error('No test-results/current.json found. Run tests first.')
  process.exit(1)
}

fs.copyFileSync(currentPath, baselinePath)
console.log('Baseline updated from current run.')
console.log('Commit test-results/baseline.json to lock in these durations.')
