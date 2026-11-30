import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    // The manifest lets scripts/check-budgets.ts measure each entry's initial JavaScript.
    manifest: true,
    sourcemap: false,
  },
});
