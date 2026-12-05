import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

// The plugin looks for the Worker's required secrets in the environment (or .dev.vars / .env). A key
// generated for this run satisfies it without writing a secret anywhere (D-058).
process.env['AUTH_THROTTLE_KEY'] ??= randomBytes(32).toString('base64');
process.env['MFA_TOTP_KEYS'] ??= `t1:${randomBytes(32).toString('base64')}`;
process.env['MFA_RECOVERY_KEYS'] ??= `r1:${randomBytes(32).toString('base64')}`;

// Coverage thresholds (D-048), measured with Istanbul (D-057). Web thresholds are set in T0.7.
const backendThresholds = { lines: 90, functions: 90, statements: 90, branches: 85 };

const apiWrangler = fileURLToPath(new URL('./apps/api/wrangler.jsonc', import.meta.url));
// Applied to each test file's isolated D1 by the setup file (D-072).
const apiMigrations = await readD1Migrations(
  fileURLToPath(new URL('./apps/api/migrations', import.meta.url)),
);

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'shared', include: ['packages/shared/src/**/*.test.ts'] } },
      {
        // The API in the real Workers runtime (D-057).
        plugins: [
          cloudflareTest({
            wrangler: { configPath: apiWrangler },
            miniflare: {
              // The throttle key is generated for every run: no secret is ever committed (D-058).
              bindings: {
                TEST_MIGRATIONS: apiMigrations,
              },
            },
          }),
        ],
        test: {
          name: 'api',
          include: ['apps/api/src/**/*.test.ts'],
          exclude: ['apps/api/src/**/*.node.test.ts'],
          setupFiles: ['apps/api/src/testing/apply-migrations.setup.ts'],
          // Random order on every run proves the tests do not depend on each other; a failure
          // prints its seed for replay with --sequence.seed.
          sequence: { shuffle: true },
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
        // Vitest setup files run before every test file; they hold no logic of their own.
        'apps/api/src/testing/*.setup.ts',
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
