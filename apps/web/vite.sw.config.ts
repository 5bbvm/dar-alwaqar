// The service worker's build (T0.7 plan P3.3, D-100): a second, self-contained build that runs
// after the app's and writes only dist/sw.js, at a stable name so the browser checks it for updates.
// It reads the app build's manifest for the precache list and the version.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type UserConfig } from 'vite';
import { precacheList, precacheVersion, type ViteManifest } from './scripts/lib/precache.ts';

const dist = (file: string) => fileURLToPath(new URL(`./dist/${file}`, import.meta.url));
const src = (file: string) => fileURLToPath(new URL(`./src/${file}`, import.meta.url));

/** The worker's own sources (sw/ may import only sw/* and the PWA constants, D-100). */
const workerSource = (): string =>
  [
    ...readdirSync(src('sw'))
      .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
      .sort()
      .map((name) => `sw/${name}`),
    'platform/pwa/constants.ts',
  ]
    .map((file) => `${file}\n${readFileSync(src(file), 'utf8')}`)
    .join('\0');

export default defineConfig((): UserConfig => {
  const manifest = JSON.parse(readFileSync(dist('.vite/manifest.json'), 'utf8')) as ViteManifest;
  const list = precacheList(manifest);
  const version = precacheVersion(list, readFileSync(dist('index.html'), 'utf8'), workerSource());
  return {
    define: {
      __SW_PRECACHE__: JSON.stringify(list),
      __SW_VERSION__: JSON.stringify(version),
    },
    publicDir: false,
    build: {
      outDir: 'dist',
      emptyOutDir: false,
      copyPublicDir: false,
      manifest: false,
      sourcemap: false,
      rollupOptions: {
        input: fileURLToPath(new URL('./src/sw/sw.ts', import.meta.url)),
        output: { format: 'iife', entryFileNames: 'sw.js' },
      },
    },
  };
});
