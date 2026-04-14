import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globals: true,
    reporters: ['verbose', 'json'],
    outputFile: {
      json: 'test-results/current.json',
    },
    globalSetup: './vitest.setup.ts',
    // Cap parallelism to the pool size when it is known ahead of time
    // (e.g. MOBLIGHT_POOL_SIZE=2 npx vitest run). Without the env var Vitest
    // uses its default (CPU count), which is fine — extra workers simply queue
    // on the pool server until a device becomes available.
    maxWorkers: process.env.MOBLIGHT_POOL_SIZE
      ? parseInt(process.env.MOBLIGHT_POOL_SIZE, 10)
      : undefined,
  },
})
