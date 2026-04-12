  import { defineConfig } from './packages/client/src/config'

  export default defineConfig({
    daemon: { timeout: 20000 },
    runner: 'vitest',
  })