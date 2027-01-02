import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

// The plugin looks for the Worker's required secrets in the environment (or .dev.vars / .env). A key
// generated for this run satisfies it without writing a secret anywhere (D-058).
process.env['AUTH_THROTTLE_KEY'] ??= randomBytes(32).toString('base64');
process.env['MFA_TOTP_KEYS'] ??= `t1:${randomBytes(32).toString('base64')}`;
process.env['MFA_RECOVERY_KEYS'] ??= `r1:${randomBytes(32).toString('base64')}`;
process.env['NOTES_KEYS'] ??= `n1:${randomBytes(32).toString('base64')}`;
process.env['VAPID_PRIVATE_KEY'] ??= randomBytes(32).toString('base64url');

// A public age key whose private half was never kept: the jobs Worker needs one to write a backup.
const TEST_RECIPIENT = 'age1qzq4hla2x5z9n2j93glhc5e0wzuwtzwzpesd0lu3zu3qycvtws9qy6rgwu';

// Coverage thresholds (D-048), measured with Istanbul (D-057). The web app uses the same values
// (D-100); its entry and service-worker shims are covered by the end-to-end tests instead.
const backendThresholds = { lines: 90, functions: 90, statements: 90, branches: 85 };
const webThresholds = backendThresholds;

const apiWrangler = fileURLToPath(new URL('./apps/api/wrangler.jsonc', import.meta.url));
const jobsWrangler = fileURLToPath(new URL('./apps/api/wrangler.jobs.jsonc', import.meta.url));
// Applied to each test file's isolated D1 by the setup file (D-072), without the breached-password
// data (`isBlocklistData` in apps/api/scripts/lib/migrations.ts): no test needs it, and it would add tens of thousands of rows to every file's database.
const apiMigrations = (
  await readD1Migrations(fileURLToPath(new URL('./apps/api/migrations', import.meta.url)))
).filter(({ name }) => !name.endsWith('_password_blocklist_data.sql'));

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
          exclude: ['apps/api/src/**/*.node.test.ts', 'apps/api/src/jobs.test.ts'],
          setupFiles: ['apps/api/src/testing/apply-migrations.setup.ts'],
          // Random order on every run proves the tests do not depend on each other; a failure
          // prints its seed for replay with --sequence.seed.
          sequence: { shuffle: true },
        },
      },
      {
        // The jobs Worker's entry with its own configuration (D-108).
        plugins: [
          cloudflareTest({
            wrangler: { configPath: jobsWrangler },
            miniflare: {
              bindings: { TEST_MIGRATIONS: apiMigrations, BACKUP_RECIPIENT: TEST_RECIPIENT },
            },
          }),
        ],
        test: {
          name: 'jobs',
          include: ['apps/api/src/jobs.test.ts'],
          setupFiles: ['apps/api/src/testing/apply-migrations.setup.ts'],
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
      {
        // The web app's components and logic, in a simulated DOM (D-100).
        oxc: { jsx: { runtime: 'automatic', importSource: 'react' } },
        test: {
          name: 'web',
          environment: 'happy-dom',
          include: ['apps/web/src/**/*.test.{ts,tsx}'],
          exclude: ['apps/web/src/**/*.node.test.ts'],
          setupFiles: ['apps/web/src/testing/setup.ts'],
          // Room for the on-demand transform of lazy chunks under a fully parallel run (see setup.ts).
          testTimeout: 20_000,
          sequence: { shuffle: true },
        },
      },
      {
        // Web checks that read files (the token contrast, the headers file) and the web scripts.
        test: {
          name: 'web-node',
          include: ['apps/web/src/**/*.node.test.ts', 'apps/web/scripts/**/*.test.ts'],
        },
      },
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
        'scripts/deploy/lib/**/*.ts',
        'apps/web/src/**/*.{ts,tsx}',
        'apps/web/scripts/lib/**/*.ts',
      ],
      exclude: [
        '**/*.test.{ts,tsx}',
        // The web entry only mounts the app; the end-to-end tests cover it (D-100).
        'apps/web/src/main.tsx',
        // The service worker's listener shim; its decisions are in sw/routing.ts, which is covered.
        'apps/web/src/sw/sw.ts',
        // The Workers' entries are shims covered by their own tests, which run them in workerd.
        'apps/api/src/index.ts',
        'apps/api/src/jobs.ts',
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
        'scripts/deploy/lib/**': backendThresholds,
        'apps/web/src/**': webThresholds,
        'apps/web/scripts/lib/**': webThresholds,
      },
    },
  },
});
