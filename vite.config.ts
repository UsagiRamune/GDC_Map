import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  worker: {
    // Generation workers are ES modules (Comlink + shared imports from src/gen).
    format: 'es',
  },
  build: {
    // PixiJS alone is ~500 kB minified. Keep it in its own long-cacheable chunk so app changes
    // don't make the browser re-download it, and size the warning for that known chunk.
    chunkSizeWarningLimit: 700,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [{ name: 'pixi', test: /node_modules[\\/](pixi\.js|pixi-viewport|@pixi)[\\/]/ }],
        },
      },
    },
  },
  test: {
    // gen/ and lib/ are pure logic, so plain Node is enough. Switch per-file if a test needs a DOM.
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
})
