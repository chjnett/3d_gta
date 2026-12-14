import { defineConfig } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: path.join(root, 'src'),
  base: './',
  envDir: root,                // .env.local (API keys, not in git) sits beside package.json
  logLevel: 'warn',
  server: { port: 5173, strictPort: true },
  worker: { format: 'es' },
  build: {
    target: 'esnext', outDir: path.join(root, 'dist'), emptyOutDir: true, chunkSizeWarningLimit: 8000,
    // the game, and the real-map test (동탄 북광장 from OpenStreetMap)
    rollupOptions: { input: { main: path.join(root, 'src/index.html'), dongtan: path.join(root, 'src/dongtan.html') } },
  },
});
