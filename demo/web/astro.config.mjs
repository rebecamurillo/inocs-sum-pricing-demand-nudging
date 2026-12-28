// @ts-check
import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import { fileURLToPath } from 'node:url';

// The site is static and calls the API on its own origin under /api: the dev server
// proxies it, and in Docker nginx does. Nothing in the build knows the API's address.
//
// PUBLIC_BASE_PATH is the path the built site is served under: `/` (the default: the local
// stack, nginx) or a sub-path such as `/<repository>/demo/` on GitHub Pages. Astro writes its
// own asset addresses under it, and the app reads it back as `import.meta.env.BASE_URL`
// (src/composition/site.ts). PUBLIC_STATIC_SITE=1, read there too, builds the site that is
// served with no API: Home and Play only.
const basePath = (process.env.PUBLIC_BASE_PATH ?? '').trim();

export default defineConfig({
  base: basePath === '' ? '/' : basePath,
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
