// Everything that runs Argon2 goes through here (D-034). Hashing is synchronous inside the wasm
// instance, so one hash runs at a time per isolate; this wrapper bounds how many requests may be
// queued behind it, and gives unknown accounts a dummy hash so every credential check costs one
// hash (no enumeration through timing or counts).
import type { PasswordHasher } from '../../../platform/crypto/password-hasher.ts';
import { AppError } from '../../../platform/http/problem.ts';
import { BUSY_RETRY_AFTER_SECONDS } from '../model.ts';

/**
 * A valid hash, at the current parameters, of a random value nobody holds. An unknown or disabled
 * account is verified against it. A test asserts it uses the current parameters, so a parameter
 * change cannot silently make the unknown path cheaper than the known one.
 */
export const DUMMY_PHC =
  '$argon2id$v=19$m=7168,t=5,p=1$OszilZ/PO963kLuifnma3g$V82F9S2JPhUs74xFCk30/FTpvMaPeaF2oC/CWvbmIVM';

export interface Hashing {
  /** Runs `work` in a slot, or throws 503 `service_busy` while every slot is taken (S17). */
  withSlot<T>(work: () => Promise<T>): Promise<T>;
  /** Verifies against the stored hash; a null hash (no such account) verifies the dummy and fails. */
  verify(encoded: string | null, password: string): Promise<boolean>;
  hash(password: string): Promise<string>;
}

/** The cap is per instance, so the Worker has one per isolate and each test its own. */
export function createHashing(hasher: PasswordHasher, maxInFlight: number): Hashing {
  let inFlight = 0;
  return {
    async withSlot(work) {
      if (inFlight >= maxInFlight) {
        throw new AppError(503, 'service_busy', { retryAfterSeconds: BUSY_RETRY_AFTER_SECONDS });
      }
      inFlight += 1;
      try {
        return await work();
      } finally {
        inFlight -= 1;
      }
    },
    async verify(encoded, password) {
      const matched = await hasher.verify(encoded ?? DUMMY_PHC, password);
      return encoded !== null && matched;
    },
    hash: (password) => hasher.hash(password),
  };
}
