import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  server: {
    port: 4444,
    // Proxy API calls to the trace server in dev mode.
    proxy: {
      '/api': 'http://localhost:4445',
    },
  },
})
