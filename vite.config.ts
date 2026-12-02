import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { resolve } from 'node:path';

// The renderer is served from the custom `app://interviewai` protocol in production
// (stable origin => persistent Cache API for Whisper model files) and from the Vite
// dev server in development.
export default defineConfig({
  root: resolve(__dirname, 'src/renderer'),
  base: './',
  plugins: [react(), tailwindcss()],
  build: {
    outDir: resolve(__dirname, 'dist/renderer'),
    emptyOutDir: true,
    target: 'chrome140',
    sourcemap: false,
  },
  worker: { format: 'es' },
  server: { port: 5173, strictPort: true },
  optimizeDeps: { exclude: ['@huggingface/transformers'] },
});
