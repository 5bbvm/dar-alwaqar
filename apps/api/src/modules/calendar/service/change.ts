// How the calendar is changed (T2.1, D-120): what the admin saw is checked first, and again inside the batch.
import type { Role } from '@dar-alwaqar/shared';
import type { Principal } from '../../../platform/http/principal.ts';
import { AppError } from '../../../platform/http/problem.ts';
import type { AppDeps, RequestScope } from '../../../platform/http/types.ts';
import { liveAs } from '../../accounts/index.ts';
import {
  type BatchStatement,
  type CalendarRepository,
  createCalendarRepository,
} from '../repository.ts';

export type Deps = Pick<AppDeps, 'db'>;
export type Scope = Pick<RequestScope, 'trace'>;

/** One reading of the state, and one more when it changed before the write. */
const ATTEMPTS = 2;

/** Builds the batch from the condition its audit entry must carry. Null: there is nothing to change. */
type Plan = (
  repo: CalendarRepository,
  live: BatchStatement,
) => Promise<readonly BatchStatement[] | null>;

/** `plan` reads the state and throws a refusal, or returns the batch; an aborted batch means it moved. */
export async function change(
  deps: Deps,
  caller: Principal,
  plan: Plan,
  role: Role = 'admin',
): Promise<void> {
  const repo = createCalendarRepository(deps.db);
  const live = liveAs(deps, caller, role);
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const statements = await plan(repo, live);
    if (statements === null || (await repo.commit(statements))) return;
    if (!(await repo.holds(live))) throw new AppError(401, 'unauthenticated');
  }
  throw new AppError(409, 'stale_version');
}

export const invalid = (path: string): AppError =>
  new AppError(422, 'validation_failed', { issues: [{ path, code: 'invalid_value' }] });
