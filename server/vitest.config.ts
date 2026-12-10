import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // lets tests call the Next.js app's own helpers (src/lib uses the @/ alias)
  resolve: { alias: { '@': path.resolve(import.meta.dirname, '../src') } },
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    globalSetup: ['test/globalSetup.ts'],
    setupFiles: ['test/env.ts'],
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 60000,
  },
});
