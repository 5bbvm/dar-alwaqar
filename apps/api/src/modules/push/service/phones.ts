// A person's phones (T3.2): the app registers the one it runs on, and takes it away at sign-out.
import { randomId } from '../../../platform/crypto/tokens.ts';
import type { Principal } from '../../../platform/http/principal.ts';
import { AppError } from '../../../platform/http/problem.ts';
import type { AppDeps } from '../../../platform/http/types.ts';
import { pushEndpoint } from '../../../platform/push/endpoint.ts';
import { liveAs } from '../../accounts/index.ts';
import { MAX_PHONES } from '../model.ts';
import { createPushRepository } from '../repository.ts';

type Deps = Pick<AppDeps, 'db' | 'push'>;

export async function registerPhone(
  deps: Deps,
  caller: Principal,
  { endpoint, publicKey }: { readonly endpoint: string; readonly publicKey: string },
  now: number = Date.now(),
): Promise<void> {
  // The server would call it: nothing outside the list is ever stored.
  if (pushEndpoint(endpoint) === null) {
    throw new AppError(422, 'validation_failed', {
      issues: [{ path: 'endpoint', code: 'invalid_value' }],
    });
  }
  const repo = createPushRepository(deps.db);
  const { personId } = caller;
  const current = await deps.push.identity();
  // An address answers only to the key it was made with. Stored under another, it would be refused for ever.
  if (publicKey !== current.publicKey) throw new AppError(409, 'stale_version');
  // A phone whose session ended meanwhile, at a password change for example, gets nothing.
  const live = liveAs(deps, caller, caller.activeRole);
  const [, added] = await repo.commit(
    repo.register(
      { id: randomId(), personId, endpoint, keyId: current.keyId },
      live,
      MAX_PHONES,
      now,
    ),
  );
  if (added !== 1) throw new AppError(401, 'unauthenticated');
}

/**
 * Everyone with the notifications on. Who, and nothing about their phones. A phone registered under an older key gets
 * nothing until its app is opened again, so it does not count.
 */
export async function peopleWithPush(deps: Deps): Promise<ReadonlySet<string>> {
  const { keyId } = await deps.push.identity();
  const holders = await createPushRepository(deps.db).holders(keyId);
  return new Set(holders.map(({ personId }) => personId));
}

/** Only the caller's own. Anything else is left, and not said. */
export async function forgetPhone(deps: Deps, caller: Principal, endpoint: string): Promise<void> {
  const repo = createPushRepository(deps.db);
  await repo.commit([repo.remove(caller.personId, endpoint)]);
}
