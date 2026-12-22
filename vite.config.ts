import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Renderer is loaded from disk (file://) inside Electron, or from Vite during development.
export default defineConfig({
  plugins: [react()],
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'chrome120',
    sourcemap: false,
  },
  server: {
    host: '127.0.0.1',
    port: 5175,
    strictPort: true,
    proxy: {
      '/api': { target: 'http://127.0.0.1:18383', changeOrigin: false },
      '/ws': { target: 'ws://127.0.0.1:18383', ws: true },
    },
  },
})
