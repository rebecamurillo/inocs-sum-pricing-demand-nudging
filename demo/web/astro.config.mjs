// @ts-check
import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import { fileURLToPath } from 'node:url';

// The site is static and calls the API on its own origin under /api: the dev server
// proxies it, and in Docker nginx does. Nothing in the build knows the API's address.
export default defineConfig({
  integrations: [react()],
  server: { port: 4400 },
  vite: {
    server: {
      strictPort: true,
      // Play inlines `../contracts/play-bundle.schema.json` (`?raw`); the dev server serves
      // files outside this folder only when they are allowed here.
      fs: {
        allow: [
          fileURLToPath(new URL('.', import.meta.url)),
          fileURLToPath(new URL('../contracts', import.meta.url)),
        ],
      },
      proxy: {
        '/api': {
          target: process.env.API_PROXY_TARGET ?? 'http://localhost:8100',
          changeOrigin: true,
        },
      },
    },
  },
});
