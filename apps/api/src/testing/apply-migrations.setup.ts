// Vitest setup (D-072): applies the migrations to the test file's isolated D1 before its tests run.
// TEST_MIGRATIONS exists only in tests, so it is read and checked here instead of widening the
// Worker's Env type.
import { applyD1Migrations, type D1Migration } from 'cloudflare:test';
import { env } from 'cloudflare:workers';

const isMigration = (value: unknown): value is D1Migration =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { name?: unknown }).name === 'string' &&
  Array.isArray((value as { queries?: unknown }).queries) &&
  (value as { queries: unknown[] }).queries.every((query) => typeof query === 'string');

const migrations: unknown = Reflect.get(env, 'TEST_MIGRATIONS');
if (env.DB === undefined || !Array.isArray(migrations) || !migrations.every(isMigration)) {
  throw new Error('The test D1 binding or TEST_MIGRATIONS is missing.');
}
await applyD1Migrations(env.DB, migrations);
