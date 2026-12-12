// What every accounts service function needs, built once when the module registers (per isolate):
// the platform deps, the repository, the hash cap, the throttle's keyed hash (S10) and the
// second-factor port (T0.5b).
import { createHmac } from '../../../platform/crypto/digest.ts';
import type { AppDeps } from '../../../platform/http/types.ts';
import { MAX_HASHES_IN_FLIGHT } from '../model.ts';
import { type AccountsRepository, createAccountsRepository } from '../repository.ts';
import { createHashing, type Hashing } from './hashing.ts';
import type { SecondFactorGate } from './second-factor.ts';

export interface AccountsOptions {
  /** Hash slots per isolate; production uses the default (S17). Tests lower or raise it. */
  readonly maxHashesInFlight?: number;
  /**
   * Builds the second-factor port (the mfa module's gate, wired by `app.ts`). Required, so no
   * composition can drop it: without a gate, an admin could never be given a session at all.
   */
  readonly secondFactor: (deps: AppDeps) => SecondFactorGate;
}

export interface AccountsContext {
  readonly deps: AppDeps;
  readonly repo: AccountsRepository;
  readonly hashing: Hashing;
  /** HMAC-SHA-256 of a login code under `AUTH_THROTTLE_KEY`, as hex. */
  readonly hmac: (loginCode: string) => Promise<string>;
  readonly secondFactor: SecondFactorGate;
}

export function createAccountsContext(deps: AppDeps, options: AccountsOptions): AccountsContext {
  return {
    deps,
    repo: createAccountsRepository(deps.db),
    hashing: createHashing(deps.passwordHasher, options.maxHashesInFlight ?? MAX_HASHES_IN_FLIGHT),
    hmac: createHmac(deps.config.authThrottleKey),
    secondFactor: options.secondFactor(deps),
  };
}
