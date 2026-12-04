import { fileURLToPath } from 'node:url';
import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

// Coverage thresholds (D-048), measured with Istanbul (D-057). Web thresholds are set in T0.7.
const backendThresholds = { lines: 90, functions: 90, statements: 90, branches: 85 };

const apiWrangler = fileURLToPath(new URL('./apps/api/wrangler.jsonc', import.meta.url));

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'shared', include: ['packages/shared/src/**/*.test.ts'] } },
      {
        // The API in the real Workers runtime (D-057).
        plugins: [cloudflareTest({ wrangler: { configPath: apiWrangler } })],
        test: {
          name: 'api',
          include: ['apps/api/src/**/*.test.ts'],
          exclude: ['apps/api/src/**/*.node.test.ts'],
        },
      },
      {
        // API tooling and the startup test, in Node.
        test: {
          name: 'api-node',
          include: ['apps/api/src/**/*.node.test.ts', 'apps/api/scripts/**/*.test.ts'],
          testTimeout: 60_000,
          // Keep wrangler's own log files inside the git-ignored .wrangler folder.
          env: { WRANGLER_LOG_PATH: 'apps/api/.wrangler/logs', WRANGLER_SEND_METRICS: 'false' },
        },
      },
      {
        test: {
          name: 'api-client',
          include: [
            'packages/api-client/src/**/*.test.ts',
            'packages/api-client/scripts/**/*.test.ts',
          ],
        },
      },
      { test: { name: 'scripts', include: ['scripts/**/*.test.ts'] } },
    ],
    coverage: {
      provider: 'istanbul',
      include: [
        'packages/shared/src/**/*.ts',
        'apps/api/src/**/*.ts',
        'apps/api/scripts/lib/**/*.ts',
        'packages/api-client/src/**/*.ts',
        'packages/api-client/scripts/lib/**/*.ts',
        'scripts/lib/**/*.ts',
      ],
      exclude: [
        '**/*.test.ts',
        // The Worker entry is a shim covered by the startup test, which runs it in workerd.
        'apps/api/src/index.ts',
        // Generated (D-059).
        'packages/api-client/src/schema.gen.ts',
      ],
      reporter: ['text-summary', 'text'],
      thresholds: {
        'packages/shared/src/**': backendThresholds,
        'apps/api/src/**': backendThresholds,
        'apps/api/scripts/lib/**': backendThresholds,
        'packages/api-client/**': backendThresholds,
        'scripts/lib/**': backendThresholds,
      },
    },
  },
});
