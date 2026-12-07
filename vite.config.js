import { defineConfig } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: path.join(root, 'src'),
  base: './',
  logLevel: 'warn',
  server: { port: 5173, strictPort: true },
  worker: { format: 'es' },
  build: { target: 'esnext', outDir: path.join(root, 'dist'), emptyOutDir: true, chunkSizeWarningLimit: 8000 },
});
