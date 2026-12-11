import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { fontPreloadTag } from './scripts/lib/font-preload.ts';
import { MODULE_MAP_FILE, moduleMap } from './scripts/lib/module-map.ts';

/** Adds the 400 font's preload to the built page (design V8); the dev server skips it. */
const preloadFont: Plugin = {
  name: 'dar-font-preload',
  apply: 'build',
  transformIndexHtml: {
    order: 'post',
    handler: (_, context) => [fontPreloadTag(Object.keys(context.bundle ?? {}))],
  },
};

/** Writes which source modules each chunk holds, for the role isolation check (T0.7 plan S15). */
const writeModuleMap = (): Plugin => {
  let root = '';
  return {
    name: 'dar-module-map',
    apply: 'build',
    configResolved: (config) => {
      root = config.root;
    },
    generateBundle(_, bundle) {
      const chunks = Object.values(bundle).flatMap((output) =>
        output.type === 'chunk' ? [{ fileName: output.fileName, moduleIds: output.moduleIds }] : [],
      );
      this.emitFile({
        type: 'asset',
        fileName: MODULE_MAP_FILE,
        source: `${JSON.stringify(moduleMap(chunks, root), null, 2)}\n`,
      });
    },
  };
};

export default defineConfig({
  plugins: [react(), tailwindcss(), preloadFont, writeModuleMap()],
  build: {
    // The manifest lets scripts/check-budgets.ts measure each role's first load (D-064, D-100).
    manifest: true,
    sourcemap: false,
    // Every supported browser has native modulepreload; the polyfill would only add bytes.
    modulePreload: { polyfill: false },
  },
});
