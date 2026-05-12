import { defineConfig } from '@moblight/client'

export default defineConfig({
  // List the devices to run the suite on. When omitted, moblight uses
  // every device returned by `adb devices` in parallel.
  // devices: [
  //   { serial: 'emulator-5554', name: 'Pixel 8 API 35' },
  //   { serial: 'emulator-5556', name: 'Pixel 6 API 33' },
  // ],

  // How long the client waits for the daemon to come up after `moblight connect`.
  daemon: { timeout: 20_000 },

  // Trace recording — drives `moblight serve` / `moblight show-trace`.
  // mode: 'off' | 'on' | 'on-failure' | 'on-retry'
  trace: {
    mode: 'on-failure',
    screenshots: 'on-action',
  },

  // Default per-test timeout. Individual tests can still override.
  timeout: 30_000,

  // Where Vitest writes its reporter output.
  reporter: 'json',
  outputDir: 'results',
})
