// What every accounts service function needs, built once when the module registers (per isolate):
// the platform deps, the repository, the hash cap and the throttle's keyed hash (S10).
import { createHmac } from '../../../platform/crypto/digest.ts';
import type { AppDeps } from '../../../platform/http/types.ts';
import { MAX_HASHES_IN_FLIGHT } from '../model.ts';
import { type AccountsRepository, createAccountsRepository } from '../repository.ts';
import { createHashing, type Hashing } from './hashing.ts';

export interface AccountsOptions {
  /** Hash slots per isolate; production uses the default (S17). Tests lower or raise it. */
  readonly maxHashesInFlight?: number;
}

export interface AccountsContext {
  readonly deps: AppDeps;
  readonly repo: AccountsRepository;
  readonly hashing: Hashing;
  /** HMAC-SHA-256 of a login code under `AUTH_THROTTLE_KEY`, as hex. */
  readonly hmac: (loginCode: string) => Promise<string>;
}

export function createAccountsContext(
  deps: AppDeps,
  options: AccountsOptions = {},
): AccountsContext {
  return {
    deps,
    repo: createAccountsRepository(deps.db),
    hashing: createHashing(deps.passwordHasher, options.maxHashesInFlight ?? MAX_HASHES_IN_FLIGHT),
    hmac: createHmac(deps.config.authThrottleKey),
  };
}
