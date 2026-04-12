import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globals: true,
    reporters: ['verbose', 'json'],
    outputFile: {
      json: 'test-results/current.json',
    },
  },
})
