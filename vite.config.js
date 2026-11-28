import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { copyFileSync, existsSync } from 'node:fs';

export default defineConfig({
  root: './',
  publicDir: 'public',
  plugins: [
    {
      name: 'copy-sw-to-dist',
      closeBundle() {
        if (existsSync('sw.js')) {
          copyFileSync('sw.js', 'dist/sw.js');
          console.log('[vite] sw.js copied to dist/sw.js');
        }
      }
    }
  ],
  server: {
    port: 5173,
    host: true,
    open: false
  },
  preview: {
    port: 4173,
    host: true
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: false,
    minify: 'esbuild',
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html')
      }
    }
  }
});
