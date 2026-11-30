import { defineConfig } from 'vitest/config';

// Coverage thresholds (D-048). Web thresholds are set in T0.7.
const backendThresholds = { lines: 90, functions: 90, statements: 90, branches: 85 };

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'shared', include: ['packages/shared/src/**/*.test.ts'] } },
      { test: { name: 'api', include: ['apps/api/src/**/*.test.ts'] } },
      { test: { name: 'scripts', include: ['scripts/**/*.test.ts'] } },
    ],
    coverage: {
      provider: 'v8',
      include: ['packages/shared/src/**/*.ts', 'apps/api/src/**/*.ts', 'scripts/lib/**/*.ts'],
      exclude: ['**/*.test.ts'],
      reporter: ['text-summary', 'text'],
      thresholds: {
        'packages/shared/src/**': backendThresholds,
        'apps/api/src/**': backendThresholds,
        'scripts/lib/**': backendThresholds,
      },
    },
  },
});
