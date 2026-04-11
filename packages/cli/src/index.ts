#!/usr/bin/env node
import { Command } from 'commander'
import { connectCommand } from './commands/connect'
import { runCommand } from './commands/run'
import { exploreCommand } from './commands/explore'

const program = new Command()

program
  .name('moblight')
  .description('moblight CLI — event-driven Android test automation')
  .version('0.1.0')

program.addCommand(connectCommand)
program.addCommand(runCommand)
program.addCommand(exploreCommand)

program.parse(process.argv)
