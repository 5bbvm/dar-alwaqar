import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { fontPreloadTag } from './scripts/lib/font-preload.ts';

/** Adds the 400 font's preload to the built page (design V8); the dev server skips it. */
const preloadFont: Plugin = {
  name: 'dar-font-preload',
  apply: 'build',
  transformIndexHtml: {
    order: 'post',
    handler: (_, context) => [fontPreloadTag(Object.keys(context.bundle ?? {}))],
  },
};

export default defineConfig({
  plugins: [react(), tailwindcss(), preloadFont],
  build: {
    // The manifest lets scripts/check-budgets.ts measure each role's first load (D-064, D-100).
    manifest: true,
    sourcemap: false,
    // Every supported browser has native modulepreload; the polyfill would only add bytes.
    modulePreload: { polyfill: false },
  },
});
