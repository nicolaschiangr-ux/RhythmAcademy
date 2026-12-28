import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  plugins: [react()],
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
  build: {
    target: 'esnext',
  },
  optimizeDeps: {
    exclude: ['verovio'],
  },
});
