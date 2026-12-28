import { defineConfig } from 'vitest/config';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  resolve: {
    alias: {
      '@rhythm-academy/score-compiler': fileURLToPath(
        new URL('./packages/score-compiler/src/index.ts', import.meta.url)
      ),
      '@rhythm-academy/judge-core': fileURLToPath(
        new URL('./packages/judge-core/src/index.ts', import.meta.url)
      ),
    },
  },
  test: {
    include: ['tests/**/*.test.ts', 'packages/**/*.test.ts'],
    environment: 'node',
    testTimeout: 20000,
  },
});
