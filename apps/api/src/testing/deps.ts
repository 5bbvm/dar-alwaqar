// Dependencies for apps built outside a request path: tests that never touch D1, and the contract
// build. Using the database from them is a bug, so every call throws.
import type { Database } from '../platform/db/database.ts';
import type { AppDeps } from '../platform/http/types.ts';

const unavailable = (): never => {
  throw new Error('No database in this context.');
};

export const NO_DATABASE: Database = {
  all: async () => unavailable(),
  first: async () => unavailable(),
  run: async () => unavailable(),
  commit: async () => unavailable(),
};

/** Deps for an app whose routes never reach the database. */
export const NO_DB_DEPS: AppDeps = { db: NO_DATABASE };
