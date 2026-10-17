async function loadInternal(): Promise<typeof import('@moblight/client/internal')> {
  return await import('@moblight/client/internal')
}

/** Runs adb (resolved the same way as the client: ANDROID_HOME, default SDK paths, then PATH). */
export async function execAdb(args: string[]): Promise<{ stdout: string; stderr: string }> {
  return (await loadInternal()).execAdb(args)
}

export async function adbPath(): Promise<string> {
  return (await loadInternal()).adbPath()
}

/** Lists devices in the `device` state. Exits with a clear message when adb itself is unavailable. */
export async function detectDevices(): Promise<Array<{ serial: string }>> {
  let stdout: string
  try {
    ;({ stdout } = await execAdb(['devices']))
  } catch (err) {
    console.error((err as Error).message)
    process.exit(1)
  }
  return stdout
    .split('\n')
    .slice(1)
    .filter((l) => l.includes('\tdevice'))
    .map((l) => ({ serial: l.split('\t')[0]!.trim() }))
}
