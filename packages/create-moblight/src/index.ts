#!/usr/bin/env node
import { spawnSync } from 'child_process'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'fs'
import { isAbsolute, join, resolve } from 'path'

type PM = 'npm' | 'pnpm' | 'yarn' | 'bun'

const VERSIONS = {
  moblight: 'latest',
  client: 'latest',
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
  const projectName = sanitizeName(targetDir.split(/[\\/]/).pop() || 'moblight-tests')

  console.log(`\nScaffolding moblight project in ./${dirArg}`)
  console.log(`Package manager: ${pm}\n`)

  ensureEmptyDir(targetDir, force)
  writePackageJson(targetDir, projectName)
  writeGitignore(targetDir)

  if (!runInstall(pm, targetDir)) {
    console.error('\nInstall failed. Fix the error above and run install manually, then `npx moblight init`.')
    process.exit(1)
  }

  if (!runMoblightInit(pm, targetDir, withExamples)) {
    console.error('\nScaffold step failed. Run `npx moblight init` manually inside the project.')
    process.exit(1)
  }

  printNextSteps(dirArg, pm)
}

function printHelp(): void {
  console.log(`Usage: npm create moblight@latest [dir] [options]

Options:
  --examples    Copy bundled example tests (npx moblight init --examples)
  --force       Allow scaffolding into a non-empty directory
  -h, --help    Show this help

Examples:
  npm create moblight@latest my-android-tests
  npm create moblight@latest . --examples
  pnpm create moblight my-tests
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
  return name.length > 0 ? name : 'moblight-tests'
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
      test: 'moblight run',
      'moblight:install': 'moblight install',
      'moblight:connect': 'moblight connect',
      'moblight:disconnect': 'moblight disconnect',
      'moblight:serve': 'moblight serve',
    },
    devDependencies: {
      moblight: VERSIONS.moblight,
      '@moblight/client': VERSIONS.client,
      vitest: VERSIONS.vitest,
      '@vitest/ui': VERSIONS.vitestUi,
    },
  }
  writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg, null, 2) + '\n')
}

function writeGitignore(dir: string): void {
  const path = join(dir, '.gitignore')
  if (existsSync(path)) return
  writeFileSync(
    path,
    ['node_modules/', 'results/', 'traces/', '.moblight/', '*.log', ''].join('\n'),
  )
}

function runInstall(pm: PM, cwd: string): boolean {
  console.log(`Installing dependencies with ${pm}...\n`)
  const args = pm === 'yarn' ? [] : ['install']
  const result = spawnSync(pm, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' })
  return result.status === 0
}

function runMoblightInit(pm: PM, cwd: string, examples: boolean): boolean {
  const args = examples ? ['moblight', 'init', '--examples'] : ['moblight', 'init']
  const runner = pm === 'npm' ? 'npx' : pm === 'yarn' ? 'yarn' : pm === 'bun' ? 'bunx' : 'pnpm'
  const runnerArgs =
    runner === 'npx' ? ['--no', ...args] : runner === 'yarn' ? args : runner === 'bunx' ? args : ['exec', ...args]

  console.log(`\nRunning ${runner} ${runnerArgs.join(' ')}...\n`)
  const result = spawnSync(runner, runnerArgs, {
    cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  })
  return result.status === 0
}

function printNextSteps(dirArg: string, pm: PM): void {
  const cd = dirArg === '.' ? '' : `  cd ${dirArg}\n`
  const run = pm === 'npm' ? 'npm test' : `${pm} test`
  console.log(`\nDone. Next steps:\n`)
  console.log(cd + '  npx moblight install   # push daemon APK to a connected device')
  console.log('  npx moblight connect   # start daemon + ADB tunnel')
  console.log(`  ${run}                  # run the example suite\n`)
}

main()
