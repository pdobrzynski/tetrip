#!/usr/bin/env node
import { Command } from 'commander'
import { connectCommand } from './commands/connect'
import { disconnectCommand } from './commands/disconnect'
import { initCommand } from './commands/init'
import { runCommand } from './commands/run'
import { installCommand } from './commands/install'
import { showTraceCommand } from './commands/show-trace'
import { serveCommand } from './commands/serve'
import { doctorCommand } from './commands/doctor'
import { caCommand } from './commands/ca'

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { version } = require('../package.json') as { version: string }

const program = new Command()

program.name('moblight').description('moblight CLI - event-driven Android test automation').version(version)

program.addCommand(initCommand)
program.addCommand(installCommand)
program.addCommand(connectCommand)
program.addCommand(disconnectCommand)
program.addCommand(runCommand)
program.addCommand(showTraceCommand)
program.addCommand(serveCommand)
program.addCommand(doctorCommand)
program.addCommand(caCommand)

program.parse(process.argv)
