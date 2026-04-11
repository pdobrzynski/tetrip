import { Command } from 'commander'
import path from 'path'

export const runCommand = new Command('run')
  .description('Execute a test file against a connected device')
  .argument('<file>', 'Path to the test file (e.g. examples/login-flow.test.ts)')
  .option('-s, --serial <serial>', 'Target a specific device by serial')
  .action(async (file: string, opts) => {
    const resolved = path.resolve(process.cwd(), file)
    console.log(`Running: ${resolved}`)

    // Delegate to vitest / jest — whichever the project uses
    const { execFile } = await import('child_process')
    const runner = process.env.MOBLIGHT_RUNNER ?? 'npx vitest run'
    const [cmd, ...args] = runner.split(' ')

    execFile(cmd, [...args, resolved], { env: { ...process.env, MOB_SERIAL: opts.serial } },
      (err, stdout, stderr) => {
        if (stdout) process.stdout.write(stdout)
        if (stderr) process.stderr.write(stderr)
        if (err) process.exit(err.code ?? 1)
      }
    )
  })
