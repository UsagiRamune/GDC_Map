import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  worker: {
    // Generation workers are ES modules (Comlink + shared imports from src/gen).
    format: 'es',
  },
  test: {
    // gen/ and lib/ are pure logic, so plain Node is enough. Switch per-file if a test needs a DOM.
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
})
