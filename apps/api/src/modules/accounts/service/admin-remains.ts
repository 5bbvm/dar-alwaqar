// Whether an active admin would remain, for the erasure module (T0.8d, D-107): without one nobody can
// manage accounts, and only the bootstrap command brings an admin back.
import type { AppDeps } from '../../../platform/http/types.ts';
import { createAccountsRepository } from '../repository.ts';
import type { BatchStatement } from './second-factor.ts';

/** A condition for an erasure's own batch, read after its deletions: an active admin remains. */
export const activeAdminRemains = (deps: Pick<AppDeps, 'db'>): BatchStatement =>
  createAccountsRepository(deps.db).activeAdminExists();

/** The people who hold an active admin account. */
export const listActiveAdminIds = (deps: Pick<AppDeps, 'db'>): Promise<string[]> =>
  createAccountsRepository(deps.db).activeAdminIds();
