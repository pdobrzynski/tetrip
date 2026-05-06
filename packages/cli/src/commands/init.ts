import { Command } from 'commander'
import { existsSync, mkdirSync, readFileSync, writeFileSync, cpSync, readdirSync, statSync } from 'fs'
import { dirname, join, relative } from 'path'

const TEMPLATE_DIR_CANDIDATES = [
  // Workspace dev: packages/cli/dist/commands/../../templates
  // Published:    node_modules/moblight/dist/commands/../../templates
  join(__dirname, '../../templates'),
  // Workspace dev (alt): packages/cli/templates relative to source tree
  join(__dirname, '../../../templates'),
]

function findTemplatesDir(): string | null {
  return TEMPLATE_DIR_CANDIDATES.find((p) => existsSync(p) && existsSync(join(p, 'moblight.config.ts'))) ?? null
}

export const initCommand = new Command('init')
  .description('Scaffold moblight.config.ts and a starter test in the current directory')
  .option('--examples', 'Also copy the bundled example tests into ./examples')
  .option('--force', 'Overwrite existing files')
  .action((opts: { examples?: boolean; force?: boolean }) => {
    const templates = findTemplatesDir()
    if (!templates) {
      console.error('moblight templates directory not found. Reinstall the moblight package.')
      process.exit(1)
    }

    const cwd = process.cwd()
    const force = !!opts.force
    let wrote = 0
    let skipped = 0

    wrote += writeIfMissing(
      join(templates, 'moblight.config.ts'),
      join(cwd, 'moblight.config.ts'),
      force,
    )
      ? 1
      : (skipped++, 0)

    wrote += writeIfMissing(
      join(templates, 'tests/example.test.ts'),
      join(cwd, 'tests/example.test.ts'),
      force,
    )
      ? 1
      : (skipped++, 0)

    if (opts.examples) {
      const exSrc = join(templates, 'examples')
      const exDst = join(cwd, 'examples')
      if (existsSync(exDst) && !force) {
        console.log(`  skip   ./examples/  (already exists; pass --force to overwrite)`)
        skipped++
      } else {
        copyDirVerbose(exSrc, exDst, cwd)
        wrote += countFiles(exSrc)
      }
    }

    console.log(`\n${wrote} file(s) written, ${skipped} skipped.\n`)
    printNextSteps(opts.examples)
  })

function writeIfMissing(srcPath: string, dstPath: string, force: boolean): boolean {
  const rel = relative(process.cwd(), dstPath).split('\\').join('/')
  if (existsSync(dstPath) && !force) {
    console.log(`  skip   ./${rel}  (already exists; pass --force to overwrite)`)
    return false
  }
  mkdirSync(dirname(dstPath), { recursive: true })
  writeFileSync(dstPath, readFileSync(srcPath))
  console.log(`  write  ./${rel}`)
  return true
}

function copyDirVerbose(src: string, dst: string, cwd: string): void {
  cpSync(src, dst, { recursive: true })
  for (const entry of readdirSync(src)) {
    const child = join(src, entry)
    const rel = relative(cwd, join(dst, entry)).split('\\').join('/')
    if (statSync(child).isDirectory()) {
      console.log(`  write  ./${rel}/  (${countFiles(child)} files)`)
    } else {
      console.log(`  write  ./${rel}`)
    }
  }
}

function countFiles(dir: string): number {
  let n = 0
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry)
    if (statSync(p).isDirectory()) n += countFiles(p)
    else n++
  }
  return n
}

function printNextSteps(includesExamples?: boolean): void {
  console.log('Next steps:')
  console.log('  1.  Install the daemon on connected devices:')
  console.log('        npx moblight install')
  console.log('  2.  Start the daemon and open the ADB tunnel:')
  console.log('        npx moblight connect')
  console.log('  3.  Edit ./tests/example.test.ts — replace APP_ID and the locator IDs.')
  console.log('  4.  Run the suite:')
  console.log('        npx moblight run')
  if (includesExamples) {
    console.log('')
    console.log('The bundled examples target the moblight reference test app (com.nova.testapp).')
    console.log('See ./examples/README.md for setup details.')
  }
  console.log('')
}
