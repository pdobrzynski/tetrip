import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@moblight/shared/roles': fileURLToPath(new URL('../client/src/state/roles.ts', import.meta.url)),
      '@moblight/shared/locatorSuggest': fileURLToPath(
        new URL('../client/src/state/locatorSuggest.ts', import.meta.url)
      ),
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  server: {
    port: 4444,
    // Proxy API calls to the trace server in dev mode.
    proxy: {
      '/api': { target: 'http://localhost:4445', changeOrigin: true },
    },
  },
})
