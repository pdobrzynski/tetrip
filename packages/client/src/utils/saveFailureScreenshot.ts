import fs from 'fs/promises'
import path from 'path'
import { GrpcClient } from '../transport/GrpcClient.js'

/**
 * Takes a screenshot and saves it to screenshots/failure-{timestamp}.jpg
 * relative to the current working directory.
 * Returns the absolute path, or null if the capture fails for any reason.
 */
export async function saveFailureScreenshot(grpc: GrpcClient): Promise<string | null> {
  try {
    const result = await grpc.screenshot()
    const jpeg = Buffer.from(result.jpeg)
    const dir = path.join(process.cwd(), 'screenshots')
    await fs.mkdir(dir, { recursive: true })
    const file = path.join(dir, `failure-${Date.now()}.jpg`)
    await fs.writeFile(file, jpeg)
    return file
  } catch {
    return null
  }
}
