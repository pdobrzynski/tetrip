import { defineConfig } from '@tetrip/client'

export default defineConfig({
  // List the devices to run the suite on. When omitted, tetrip uses
  // every device returned by `adb devices` in parallel.
  // devices: [
  //   { serial: 'emulator-5554', name: 'Pixel 8 API 35' },
  //   { serial: 'emulator-5556', name: 'Pixel 6 API 33' },
  // ],

  // How long the client waits for the daemon to come up after `tetrip connect`.
  daemon: { timeout: 20_000 },

  // Trace recording - drives `tetrip serve` / `tetrip show-trace`.
  // mode: 'off' | 'on' | 'on-failure' | 'on-retry'
  trace: {
    mode: 'on-failure',
    screenshots: 'on-action',
  },

  // The on-screen keyboard stays hidden during tests - text still reaches
  // fields. 'shown' lets it show as it does for users.
  // keyboard: 'hidden',

  // Default per-test timeout. Individual tests can still override.
  timeout: 30_000,

  // Where Vitest writes its reporter output.
  reporter: 'json',
  outputDir: 'results',
})
