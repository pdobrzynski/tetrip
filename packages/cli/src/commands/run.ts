import { Command } from 'commander'
import { spawn } from 'child_process'
import path from 'path'

export const runCommand = new Command('run')
  .description('Execute a test file against a connected device')
  .argument('<file>', 'Path to the test file (e.g. examples/login-flow.test.ts)')
  .option('-s, --serial <serial>', 'Target a specific device by serial')
  .action(async (file: string, opts: { serial?: string }) => {
    const resolved = path.resolve(process.cwd(), file)
    console.log(`Running: ${resolved}`)

    const runner = process.env.MOBLIGHT_RUNNER ?? 'npx vitest run'

    // Use shell:true so npx resolves correctly on Windows and the full
    // runner string (which may contain spaces) is parsed by the shell.
    const child = spawn(runner, [resolved], {
      shell: true,
      stdio: 'inherit',
      env: { ...process.env, MOB_SERIAL: opts.serial ?? '' },
    })

    child.on('exit', (code) => {
      process.exit(code ?? 0)
    })
  })
