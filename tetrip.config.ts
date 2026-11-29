import { defineConfig } from './packages/client/src/config'

export default defineConfig({
  // devices: [
  //   { serial: 'emulator-5554', name: 'Pixel 8 API 35' },
  //   { serial: 'emulator-5556', name: 'Pixel 6 API 33' },
  // ],
  app: 'com.tetrip.testapp',
  daemon: { timeout: 20000 },
  trace: {
    mode: 'on',
    screenshots: 'on-action',
  },
  reporter: 'junit',
  outputDir: 'results',
  timeout: 10000
})