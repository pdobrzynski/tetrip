import { Command } from 'commander'
import { execFile } from 'child_process'
import { promisify } from 'util'

const execFileAsync = promisify(execFile)

export const disconnectCommand = new Command('disconnect')
  .description('Stop the moblight daemon and remove the ADB port forward')
  .option('-s, --serial <serial>', 'Target a specific device by serial')
  .action(async (opts) => {
    const serial: string | undefined = opts.serial
    const serialArgs = serial ? ['-s', serial] : []

    console.log('Stopping daemon...')
    try {
      await execFileAsync('adb', [...serialArgs, 'shell', 'am', 'force-stop', 'com.moblight.daemon'])
      console.log('Daemon stopped.')
    } catch {
      console.warn('Could not stop daemon (may not be running).')
    }

    console.log('Removing port forward...')
    try {
      await execFileAsync('adb', [...serialArgs, 'forward', '--remove', 'tcp:7777'])
      console.log('Port forward removed.')
    } catch {
      console.warn('Could not remove port forward (may not exist).')
    }
  })
