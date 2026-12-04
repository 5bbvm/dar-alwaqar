// Dependencies for tests whose routes never reach the database: every database call throws.
import { UNAVAILABLE_DATABASE } from '../platform/db/unavailable.ts';
import type { AppDeps } from '../platform/http/types.ts';

export const NO_DB_DEPS: AppDeps = { db: UNAVAILABLE_DATABASE };
