import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globals: true,
    reporters: ['verbose', 'json'],
    outputFile: {
      json: 'test-results/current.json',
    },
    globalSetup: './vitest.setup.ts',
    // Set by `moblight run` before this process starts so the worker count
    // matches the device count. Without it Vitest defaults to CPU count —
    // extra workers simply queue on the pool server for a free device.
    maxWorkers: process.env.MOBLIGHT_WORKERS
      ? parseInt(process.env.MOBLIGHT_WORKERS, 10)
      : undefined,
    //retry: 1
  },
})
