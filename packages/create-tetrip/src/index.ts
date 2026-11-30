#!/usr/bin/env node
import { spawnSync } from 'child_process'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'fs'
import { isAbsolute, join, resolve } from 'path'

type PM = 'npm' | 'pnpm' | 'yarn' | 'bun'

// tetrip, @tetrip/client and create-tetrip are released together under one version.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { version: TETRIP_VERSION } = require('../package.json') as { version: string }

const VERSIONS = {
  tetrip: `^${TETRIP_VERSION}`,
  client: `^${TETRIP_VERSION}`,
  vitest: '^4',
  vitestUi: '^4',
}

function main(): void {
  const argv = process.argv.slice(2)
  if (argv.includes('-h') || argv.includes('--help')) {
    printHelp()
    process.exit(0)
  }

  const positional = argv.filter((a) => !a.startsWith('-'))
  const flags = new Set(argv.filter((a) => a.startsWith('-')))
  const dirArg = positional[0] ?? promptDirName()
  const withExamples = flags.has('--examples')
  const force = flags.has('--force')
  const pm = detectPackageManager()

  const targetDir = isAbsolute(dirArg) ? dirArg : resolve(process.cwd(), dirArg)
  const projectName = sanitizeName(targetDir.split(/[\\/]/).pop() || 'tetrip-tests')

  console.log(`\nScaffolding tetrip project in ./${dirArg}`)
  console.log(`Package manager: ${pm}\n`)

  ensureEmptyDir(targetDir, force)
  writePackageJson(targetDir, projectName)
  writeGitignore(targetDir)

  if (!runInstall(pm, targetDir)) {
    console.error('\nInstall failed. Fix the error above and run install manually, then `npx tetrip init`.')
    process.exit(1)
  }

  if (!runTetripInit(pm, targetDir, withExamples)) {
    console.error('\nScaffold step failed. Run `npx tetrip init` manually inside the project.')
    process.exit(1)
  }

  printNextSteps(dirArg, pm)
}

function printHelp(): void {
  console.log(`Usage: npm create tetrip@latest [dir] [options]

Options:
  --examples    Copy bundled example tests (npx tetrip init --examples)
  --force       Allow scaffolding into a non-empty directory
  -h, --help    Show this help

Examples:
  npm create tetrip@latest my-android-tests
  npm create tetrip@latest . --examples
  pnpm create tetrip my-tests
`)
}

function promptDirName(): string {
  console.error('Error: project directory is required.\n')
  printHelp()
  process.exit(1)
}

function detectPackageManager(): PM {
  const ua = process.env.npm_config_user_agent ?? ''
  if (ua.startsWith('pnpm')) return 'pnpm'
  if (ua.startsWith('yarn')) return 'yarn'
  if (ua.startsWith('bun')) return 'bun'
  return 'npm'
}

function sanitizeName(raw: string): string {
  const name = raw
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '-')
    .replace(/^[-_.]+/, '')
  return name.length > 0 ? name : 'tetrip-tests'
}

function ensureEmptyDir(dir: string, force: boolean): void {
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true })
    return
  }
  const entries = readdirSync(dir).filter((f) => f !== '.git')
  if (entries.length > 0 && !force) {
    console.error(`Error: directory is not empty: ${dir}`)
    console.error('Pass --force to scaffold into a non-empty directory.')
    process.exit(1)
  }
}

function writePackageJson(dir: string, name: string): void {
  const pkg = {
    name,
    version: '0.0.0',
    private: true,
    type: 'module',
    scripts: {
      test: 'tetrip run',
      'tetrip:install': 'tetrip install',
      'tetrip:connect': 'tetrip connect',
      'tetrip:disconnect': 'tetrip disconnect',
      'tetrip:serve': 'tetrip serve',
    },
    devDependencies: {
      tetrip: VERSIONS.tetrip,
      '@tetrip/client': VERSIONS.client,
      vitest: VERSIONS.vitest,
      '@vitest/ui': VERSIONS.vitestUi,
    },
  }
  writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg, null, 2) + '\n')
}

function writeGitignore(dir: string): void {
  const path = join(dir, '.gitignore')
  if (existsSync(path)) return
  writeFileSync(path, ['node_modules/', 'results/', 'traces/', '.tetrip/', '*.log', ''].join('\n'))
}

function runInstall(pm: PM, cwd: string): boolean {
  console.log(`Installing dependencies with ${pm}...\n`)
  const args = pm === 'yarn' ? [] : ['install']
  return run(pm, args, cwd)
}

function runTetripInit(pm: PM, cwd: string, examples: boolean): boolean {
  const args = examples ? ['tetrip', 'init', '--examples'] : ['tetrip', 'init']
  const runner = pm === 'npm' ? 'npx' : pm === 'yarn' ? 'yarn' : pm === 'bun' ? 'bunx' : 'pnpm'
  const runnerArgs =
    runner === 'npx' ? ['--no', ...args] : runner === 'yarn' ? args : runner === 'bunx' ? args : ['exec', ...args]

  console.log(`\nRunning ${runner} ${runnerArgs.join(' ')}...\n`)
  return run(runner, runnerArgs, cwd)
}

/**
 * Runs a package-manager command. On Windows these are .cmd files, which only
 * start through a shell; the shell gets one command line, because passing an
 * argument list with `shell: true` is deprecated (DEP0190). The arguments are
 * fixed words of this script, so they need no quoting.
 */
function run(command: string, args: string[], cwd: string): boolean {
  const result =
    process.platform === 'win32'
      ? spawnSync([command, ...args].join(' '), { cwd, stdio: 'inherit', shell: true })
      : spawnSync(command, args, { cwd, stdio: 'inherit' })
  return result.status === 0
}

function printNextSteps(dirArg: string, pm: PM): void {
  const cd = dirArg === '.' ? '' : `  cd ${dirArg}\n`
  const run = pm === 'npm' ? 'npm test' : `${pm} test`
  console.log(`\nDone. Next steps:\n`)
  console.log(cd + '  npx tetrip install   # push daemon APK to a connected device')
  console.log('  npx tetrip connect   # start daemon + ADB tunnel')
  console.log(`  ${run}                  # run the example suite\n`)
}

main()
