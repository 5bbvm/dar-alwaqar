import Argon2, { Argon2Type, Argon2Version } from '@phi-ag/argon2';
import wasm from '@phi-ag/argon2/argon2.wasm';
import { describe, expect, it } from 'vitest';
import {
  bytesEqual,
  createPasswordHasher,
  normalisePassword,
  PASSWORD_HASH_PARAMS,
  PASSWORD_RAW_MAX_UNITS,
  UNAVAILABLE_PASSWORD_HASHER,
} from './password-hasher.ts';

// The same construction as the Worker entry: a precompiled module, instantiated synchronously.
const makeArgon2 = (): Argon2 => new Argon2(new WebAssembly.Instance(wasm));
const hasher = createPasswordHasher(makeArgon2);

/** The reference implementation's argon2id vector (phc-winner-argon2, test.c). */
const REFERENCE =
  '$argon2id$v=19$m=65536,t=2,p=1$c29tZXNhbHQ$CTFhFdXPJO1aFaMaO6Mm5c8y7cJHAph8ArZWb2GRPPc';

describe('the wasm build', () => {
  it('reproduces the reference implementation vector (spike criterion 2)', () => {
    // `verify` is allowlisted to D-034's parameters, so the vector goes through the raw library.
    const result = makeArgon2().tryHash('password', {
      memoryCost: 65_536,
      timeCost: 2,
      parallelism: 1,
      hashLength: 32,
      salt: new TextEncoder().encode('somesalt'),
      type: Argon2Type.Argon2id,
      version: Argon2Version.Version13,
    });
    expect(result.success && result.data.encoded).toBe(REFERENCE);
  });
});

describe('createPasswordHasher', () => {
  it("hashes with D-034's parameters and a fresh 16-byte salt each time", async () => {
    const password = 'كلمة-سر-تجريبية-123';
    const first = await hasher.hash(password);
    const second = await hasher.hash(password);
    const { memoryCost: m, timeCost: t, parallelism: p } = PASSWORD_HASH_PARAMS;
    const parts = first.split('$');
    expect(parts.slice(0, 4)).toEqual(['', 'argon2id', 'v=19', `m=${m},t=${t},p=${p}`]);
    expect(parts[4]).toHaveLength(22); // 16 bytes, unpadded base64
    expect(parts[5]).toHaveLength(43); // 32 bytes
    expect(first).not.toBe(second);
    expect(await hasher.verify(first, password)).toBe(true);
    expect(await hasher.verify(second, `${password} `)).toBe(false);
  });

  it('refuses to hash input that is not well-formed Unicode', async () => {
    await expect(hasher.hash('abc\ud800def')).rejects.toThrow(RangeError);
  });

  it('never matches input that is not well-formed Unicode', async () => {
    const encoded = await hasher.hash('a-valid-password');
    expect(await hasher.verify(encoded, 'a-valid-password\udc00')).toBe(false);
  });

  it.each([
    ['empty', () => ''],
    ['the reference vector: only D-034 parameters ever match', () => REFERENCE],
    ['argon2i', (e: string) => e.replace('argon2id', 'argon2i')],
    ['version 16', (e: string) => e.replace('v=19', 'v=16')],
    ['padded base64', (e: string) => `${e}=`],
    ['other memory', (e: string) => e.replace('m=7168', 'm=7169')],
    ['other passes', (e: string) => e.replace('t=5', 't=4')],
    ['other parallelism', (e: string) => e.replace('p=1', 'p=2')],
    ['a truncated hash', (e: string) => e.slice(0, -10)],
    ['a short salt', (e: string) => e.replace(/\$[A-Za-z0-9+/]{22}\$/, '$AAAAAAAAAAAAAAAAAAAAA$')],
    ['trailing text', (e: string) => `${e}\n`],
  ])('never matches a malformed or non-allowlisted string (%s)', async (_label, mutate) => {
    const encoded = await hasher.hash('password-for-mutation');
    expect(await hasher.verify(mutate(encoded), 'password-for-mutation')).toBe(false);
  });

  it('runs exactly one derive for a corrupt stored hash, as for a real one', async () => {
    let derives = 0;
    const counting = createPasswordHasher(() => {
      const real = makeArgon2();
      return new Proxy(real, {
        get(target, property) {
          const value: unknown = Reflect.get(target, property, target);
          if (property === 'tryHash' && typeof value === 'function') {
            return (...args: unknown[]) => {
              derives += 1;
              return value.apply(target, args);
            };
          }
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    });
    const encoded = await counting.hash('count-the-derives');
    for (const stored of ['', 'garbage', REFERENCE, encoded.replace('t=5', 't=4'), encoded]) {
      derives = 0;
      await counting.verify(stored, 'count-the-derives');
      expect(derives, stored).toBe(1);
    }
    derives = 0;
    expect(await counting.verify('garbage', 'bad\ud800')).toBe(false);
    expect(derives).toBe(0);
  });

  it('discards and rebuilds the instance after any throw from the library (S11)', async () => {
    let built = 0;
    let failNext = false;
    const flaky = createPasswordHasher(() => {
      built += 1;
      const real = makeArgon2();
      return new Proxy(real, {
        get(target, property) {
          if (property === 'tryHash' && failNext) {
            failNext = false;
            return () => {
              throw new WebAssembly.RuntimeError('trap');
            };
          }
          const value: unknown = Reflect.get(target, property, target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    });
    expect(built).toBe(1);
    const encoded = await flaky.hash('rebuild-test-password');
    failNext = true;
    await expect(flaky.verify(encoded, 'rebuild-test-password')).rejects.toThrow(
      WebAssembly.RuntimeError,
    );
    expect(await flaky.verify(encoded, 'rebuild-test-password')).toBe(true);
    expect(built).toBe(2);
  });

  it('fails loudly if the library refuses the fixed parameters', async () => {
    const refusing = createPasswordHasher(() => {
      const real = makeArgon2();
      return Object.assign(real, {
        tryHash: () => ({ success: false as const, error: 'nope' }),
      });
    });
    await expect(refusing.hash('whatever-password')).rejects.toThrow('refused');
  });
});

describe('normalisePassword', () => {
  it('applies NFKC', () => {
    expect(normalisePassword('ｐａｓｓ１２３４')).toBe('pass1234');
  });

  it('refuses a lone surrogate and input over the raw cap, and accepts the cap exactly', () => {
    expect(normalisePassword('a\ud800')).toBeNull();
    expect(normalisePassword('a'.repeat(PASSWORD_RAW_MAX_UNITS + 1))).toBeNull();
    expect(normalisePassword('a'.repeat(PASSWORD_RAW_MAX_UNITS))).toHaveLength(
      PASSWORD_RAW_MAX_UNITS,
    );
  });
});

describe('bytesEqual', () => {
  it('compares bytes, including length', () => {
    expect(bytesEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2]))).toBe(true);
    expect(bytesEqual(new Uint8Array([1, 2]), new Uint8Array([1, 3]))).toBe(false);
    expect(bytesEqual(new Uint8Array([1]), new Uint8Array([1, 0]))).toBe(false);
  });
});

describe('UNAVAILABLE_PASSWORD_HASHER', () => {
  it('fails every call', async () => {
    await expect(UNAVAILABLE_PASSWORD_HASHER.hash('x')).rejects.toThrow('No password hasher');
    await expect(UNAVAILABLE_PASSWORD_HASHER.verify('x', 'y')).rejects.toThrow(
      'No password hasher',
    );
  });
});
