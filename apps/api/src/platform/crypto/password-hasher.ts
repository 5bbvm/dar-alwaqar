// Password hashing with Argon2id at D-034's parameters (m = 7 MiB, t = 5, p = 1), on the reference
// implementation compiled to wasm (@phi-ag/argon2). Verification never relies on the library's
// own compare: it recomputes the hash and compares the bytes in constant time. Only the exact
// parameter set below ever verifies, so a tampered stored hash cannot become a resource lever; a
// later parameter change needs a DECISIONS entry and a rehash path (S11).
import type Argon2 from '@phi-ag/argon2';
import { Argon2Type, Argon2Version } from '@phi-ag/argon2';
import { fromBase64 } from './encoding.ts';

/** D-034. The only parameters `verify` accepts. */
export const PASSWORD_HASH_PARAMS = {
  memoryCost: 7168,
  timeCost: 5,
  parallelism: 1,
  hashLength: 32,
} as const;

export const SALT_BYTES = 16;

/** Raw passwords longer than this (in UTF-16 units) are refused before normalisation (S11). */
export const PASSWORD_RAW_MAX_UNITS = 512;

export interface PasswordHasher {
  /** A PHC string: `$argon2id$v=19$m=…,t=…,p=…$salt$hash`. Throws on a password that is not well formed. */
  hash(password: string): Promise<string>;
  /** Whether `password` matches `encoded`. A malformed or foreign string never matches. */
  verify(encoded: string, password: string): Promise<boolean>;
}

/**
 * The form in which a password is hashed and compared: NFKC-normalised. Null when the input is not
 * well-formed Unicode (a lone surrogate) or longer than the raw cap, so such input never reaches
 * the hash (D-074, S11).
 */
export function normalisePassword(raw: string): string | null {
  if (raw.length > PASSWORD_RAW_MAX_UNITS || !raw.isWellFormed()) return null;
  return raw.normalize('NFKC');
}

const { memoryCost: M, timeCost: T, parallelism: P } = PASSWORD_HASH_PARAMS;
/** Strict PHC parsing: argon2id, version 19, exactly the allowlisted parameters, unpadded base64. */
const PHC = new RegExp(
  `^\\$argon2id\\$v=19\\$m=${M},t=${T},p=${P}\\$([A-Za-z0-9+/]{22})\\$([A-Za-z0-9+/]{43})$`,
);

/** Constant-time comparison of equal-length byte arrays (length is not secret here). */
export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) {
    difference |= (a[index] ?? 0) ^ (b[index] ?? 0);
  }
  return difference === 0;
}

const DUMMY_SALT = new Uint8Array(SALT_BYTES).fill(0x5a);

interface StoredHash {
  readonly salt: Uint8Array;
  readonly hash: Uint8Array;
}

/** The salt and hash of an allowlisted PHC string, or null when it is anything else. */
function parseStored(encoded: string): StoredHash | null {
  const match = PHC.exec(encoded);
  if (match === null) return null;
  const salt = fromBase64(match[1] ?? '');
  const hash = fromBase64(match[2] ?? '');
  return salt.length === SALT_BYTES && hash.length === PASSWORD_HASH_PARAMS.hashLength
    ? { salt, hash }
    : null;
}

/**
 * `makeArgon2` builds an instance from the precompiled module. One instance serves the isolate;
 * after any throw from the library it is discarded and rebuilt, so a trapped wasm heap is never
 * reused (S11). The library leaves freed password bytes in the wasm heap; recorded, low risk.
 */
export function createPasswordHasher(makeArgon2: () => Argon2): PasswordHasher {
  let instance: Argon2 | undefined = makeArgon2();
  const use = <T>(work: (argon2: Argon2) => T): T => {
    instance ??= makeArgon2();
    try {
      return work(instance);
    } catch (error) {
      instance = undefined;
      throw error;
    }
  };
  const derive = (argon2: Argon2, password: string, salt: Uint8Array) =>
    argon2.tryHash(password, {
      ...PASSWORD_HASH_PARAMS,
      salt,
      type: Argon2Type.Argon2id,
      version: Argon2Version.Version13,
    });

  return {
    async hash(password) {
      if (!password.isWellFormed()) throw new RangeError('The password is not well-formed.');
      const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
      return use((argon2) => {
        const result = derive(argon2, password, salt);
        if (!result.success) throw new Error('Argon2 refused the fixed parameters.');
        return result.data.encoded;
      });
    },
    async verify(encoded, password) {
      if (!password.isWellFormed()) return false;
      const stored = parseStored(encoded);
      if (stored === null) {
        // A corrupt or foreign stored hash costs the same as a real one: one derive at the current
        // parameters against a fixed salt, whose result is thrown away.
        use((argon2) => derive(argon2, password, DUMMY_SALT));
        return false;
      }
      return use((argon2) => {
        const result = derive(argon2, password, stored.salt);
        return result.success && bytesEqual(result.data.hash, stored.hash);
      });
    },
  };
}

const unavailable = (): never => {
  throw new Error('No password hasher in this context.');
};

/** For apps built outside a request path (the contract build) and tests that never hash. */
export const UNAVAILABLE_PASSWORD_HASHER: PasswordHasher = {
  hash: async () => unavailable(),
  verify: async () => unavailable(),
};

/** Whether `encoded` is a hash `verify` would really check (the exact allowlist), not a corrupt one. */
export function isAllowlistedHash(encoded: string): boolean {
  return parseStored(encoded) !== null;
}
