import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  base: process.env.VITE_BASE_PATH || './',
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
    outDir: process.env.VITE_OUT_DIR || 'dist',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/verovio')) {
            return 'verovio';
          }
        },
      },
    },
  },
  optimizeDeps: {
    exclude: ['verovio'],
  },
});
