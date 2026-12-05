import { resolve } from 'node:path';
import { defineConfig } from 'vite';

const serverUrl = `http://localhost:${process.env.PORT ?? 8080}`;

export default defineConfig({
  root: import.meta.dirname,
  appType: 'mpa',
  server: {
    host: true, // reachable from phones on the same Wi-Fi
    proxy: {
      '/api': serverUrl,
      '/ws': { target: serverUrl, ws: true },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        index: resolve(import.meta.dirname, 'index.html'),
        board: resolve(import.meta.dirname, 'board.html'),
        admin: resolve(import.meta.dirname, 'admin.html'),
      },
    },
  },
});
