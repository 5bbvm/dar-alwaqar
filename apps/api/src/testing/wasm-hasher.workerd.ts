// The real Argon2 hasher for workerd tests, built from the same precompiled wasm as the Worker
// entry. It is a `.workerd.ts` file because the wasm import exists only under the Workers runtime:
// the Node project (tsconfig.node.json) leaves these files out.
import Argon2 from '@phi-ag/argon2';
import wasm from '@phi-ag/argon2/argon2.wasm';
import { createPasswordHasher, type PasswordHasher } from '../platform/crypto/password-hasher.ts';

const makeArgon2 = (): Argon2 => new Argon2(new WebAssembly.Instance(wasm));

export const realHasher: PasswordHasher = createPasswordHasher(makeArgon2);

/**
 * A hasher that counts calls to `hash` and `verify`, and the Argon2 derives underneath them (the
 * real cost: one `tryHash` each), and can hold `verify` open on demand.
 */
export interface SpyHasher extends PasswordHasher {
  readonly calls: { hash: number; verify: number; derive: number };
  /** While set, `verify` waits for it before running (to keep requests in flight). */
  gate: Promise<void> | null;
  /** Runs before each `hash`, to change the world between a request's checks and its write. */
  beforeHash: (() => Promise<void>) | null;
}

export function spyHasher(): SpyHasher {
  const calls = { hash: 0, verify: 0, derive: 0 };
  const inner = createPasswordHasher(() => {
    const real = makeArgon2();
    return new Proxy(real, {
      get(target, property) {
        const value: unknown = Reflect.get(target, property, target);
        if (property === 'tryHash' && typeof value === 'function') {
          return (...args: unknown[]) => {
            calls.derive += 1;
            return value.apply(target, args);
          };
        }
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  });
  const spy: SpyHasher = {
    calls,
    gate: null,
    beforeHash: null,
    async hash(password) {
      calls.hash += 1;
      if (spy.beforeHash !== null) await spy.beforeHash();
      return inner.hash(password);
    },
    async verify(encoded, password) {
      calls.verify += 1;
      if (spy.gate !== null) await spy.gate;
      return inner.verify(encoded, password);
    },
  };
  return spy;
}
