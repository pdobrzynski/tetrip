import { Command } from 'commander'
import { Device } from '@moblight/client'
import fs from 'fs'
import path from 'path'

export const exploreCommand = new Command('explore')
  .description('Crawl the foreground app for 30 seconds and dump the discovered state graph')
  .option('-s, --serial <serial>', 'Target a specific device by serial')
  .option('-d, --duration <ms>', 'Crawl duration in milliseconds', '30000')
  .option('-o, --output <file>', 'Write state graph JSON to file', 'state-graph.json')
  .action(async (opts) => {
    const duration = parseInt(opts.duration, 10)
    console.log(`Connecting...`)
    const device = await Device.connect(opts.serial)
    console.log(`Exploring for ${duration / 1000}s...`)

    // Simple random-walk explorer: tap a random clickable node every ~1.5s
    const start = Date.now()
    while (Date.now() - start < duration) {
      const tree = await device['grpc'].getTree()
      const clickable = tree.nodes.filter((n: any) => n.clickable)
      if (clickable.length > 0) {
        const target = clickable[Math.floor(Math.random() * clickable.length)]
        const cx = (target.bounds.left + target.bounds.right) / 2
        const cy = (target.bounds.top + target.bounds.bottom) / 2
        await device['grpc'].tap({ x: cx, y: cy })
      }
      await new Promise(r => setTimeout(r, 1500))
    }

    const graph = device.graph.export()
    const outPath = path.resolve(process.cwd(), opts.output)
    fs.writeFileSync(outPath, JSON.stringify(graph, null, 2))
    console.log(`Discovered ${device.graph.nodeCount} states. Graph written to ${outPath}`)

    await device.disconnect()
  })
