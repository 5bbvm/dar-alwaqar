// What every change of an account shares (T1.3a, T1.3c, D-120): one batch that starts with its audit entry,
// whose subject carries every condition of the change, and a second reading when the state moved.
import { randomTemporaryPassword } from '../../../platform/crypto/tokens.ts';
import type { Principal } from '../../../platform/http/principal.ts';
import { AppError } from '../../../platform/http/problem.ts';
import type { RequestScope } from '../../../platform/http/types.ts';
import { NewPersonSchema } from '../../people/index.ts';
import { TEMPORARY_PASSWORD_MS } from '../model.ts';
import type { BatchStatement, ManagedAccount } from '../repository.ts';
import type { AccountsContext } from './context.ts';

export type Scope = Pick<RequestScope, 'trace'>;

/** One reading of the state, and one more when it changed before the write. */
const ATTEMPTS = 2;

export const live = (context: AccountsContext, caller: Principal): BatchStatement =>
  context.repo.liveAs(caller.personId, caller.sessionKey, 'admin');

/** The name and gender in their stored form, by the people module's one rule. */
export function validPerson(input: {
  readonly fullName: string;
  readonly gender: 'male' | 'female';
}) {
  const person = NewPersonSchema.safeParse(input);
  if (person.success) return person.data;
  throw new AppError(422, 'validation_failed', {
    issues: [{ path: 'fullName', code: 'invalid_format' }],
  });
}

/**
 * Runs what `plan` makes of the current state. `plan` throws a refusal, returns null when there is
 * nothing to change, or returns the batch. An aborted batch means the state moved: the caller's own
 * session is checked, then the state is read again.
 */
export async function change(
  context: AccountsContext,
  caller: Principal,
  plan: () => Promise<readonly BatchStatement[] | null>,
): Promise<void> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const statements = await plan();
    if (statements === null || (await context.repo.commitUnlessAborted(statements))) return;
    if (!(await context.repo.holds(live(context, caller)))) {
      throw new AppError(401, 'unauthenticated');
    }
  }
  throw new AppError(409, 'stale_version');
}

/** The account, or a 404. */
export async function managed(context: AccountsContext, personId: string): Promise<ManagedAccount> {
  const account = await context.repo.findManaged(personId);
  if (account === null) throw new AppError(404, 'not_found');
  return account;
}

export async function newPassword(context: AccountsContext, now: number) {
  const temporaryPassword = randomTemporaryPassword();
  return {
    temporaryPassword,
    passwordHash: await context.hashing.withSlot(() => context.hashing.hash(temporaryPassword)),
    expiresAt: now + TEMPORARY_PASSWORD_MS,
  };
}
