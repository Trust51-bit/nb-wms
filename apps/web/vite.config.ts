import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const DEV_PORT = 5173;
const API_TARGET = 'http://127.0.0.1:8420';

// Only the permissions table is needed in the browser: aliasing to that one file keeps zod and
// the rest of the shared package out of the bundle, and resolves its `.js`-suffixed imports.
const sharedPermissions = fileURLToPath(
  new URL('../../packages/shared/src/permissions.ts', import.meta.url),
);

export default defineConfig({
  plugins: [react()],
  base: './',
  resolve: { alias: { '@nbwms/shared': sharedPermissions } },
  server: { port: DEV_PORT, proxy: { '/api': { target: API_TARGET, changeOrigin: false } } },
  build: { outDir: 'dist', emptyOutDir: true, sourcemap: false, target: 'es2022' },
});
