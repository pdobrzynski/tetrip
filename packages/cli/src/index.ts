#!/usr/bin/env node
import { Command } from 'commander'
import { connectCommand } from './commands/connect'
import { disconnectCommand } from './commands/disconnect'
import { runCommand } from './commands/run'
import { exploreCommand } from './commands/explore'
import { installDaemonCommand } from './commands/install-daemon'
import { showTraceCommand } from './commands/show-trace'
import { serveCommand } from './commands/serve'

const program = new Command()

program
  .name('moblight')
  .description('moblight CLI — event-driven Android test automation')
  .version('0.1.0')

program.addCommand(installDaemonCommand)
program.addCommand(connectCommand)
program.addCommand(disconnectCommand)
program.addCommand(runCommand)
program.addCommand(exploreCommand)
program.addCommand(showTraceCommand)
program.addCommand(serveCommand)

program.parse(process.argv)
