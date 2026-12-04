import { describe, expect, it } from 'vitest';
import {
  isAllowlistedHash,
  PASSWORD_HASH_PARAMS,
} from '../../../platform/crypto/password-hasher.ts';
import { AppError } from '../../../platform/http/problem.ts';
import { spyHasher } from '../../../testing/wasm-hasher.workerd.ts';
import { createHashing, DUMMY_PHC } from './hashing.ts';

describe('DUMMY_PHC', () => {
  it("uses D-034's current parameters, so the unknown-account path costs the same as a real one", () => {
    const { memoryCost: m, timeCost: t, parallelism: p } = PASSWORD_HASH_PARAMS;
    const parts = DUMMY_PHC.split('$');
    expect(parts.slice(0, 4)).toEqual(['', 'argon2id', 'v=19', `m=${m},t=${t},p=${p}`]);
    expect(parts[4]).toHaveLength(22);
    expect(parts[5]).toHaveLength(43);
  });

  it('is a hash the verifier really checks: verifying it runs one derive and does not match', async () => {
    expect(isAllowlistedHash(DUMMY_PHC)).toBe(true);
    const spy = spyHasher();
    expect(await spy.verify(DUMMY_PHC, 'any password at all')).toBe(false);
    expect(spy.calls.derive).toBe(1);
  });
});

describe('createHashing', () => {
  it('runs exactly one verification for an unknown account (the dummy) and never matches', async () => {
    const spy = spyHasher();
    const hashing = createHashing(spy, 4);
    expect(await hashing.verify(null, 'any password at all')).toBe(false);
    expect(spy.calls).toEqual({ hash: 0, verify: 1, derive: 1 });
  });

  it('verifies a stored hash and rejects a wrong password, one hash each', async () => {
    const spy = spyHasher();
    const hashing = createHashing(spy, 4);
    const stored = await hashing.hash('right password 1');
    expect(await hashing.verify(stored, 'right password 1')).toBe(true);
    expect(await hashing.verify(stored, 'wrong password 1')).toBe(false);
    expect(spy.calls).toEqual({ hash: 1, verify: 2, derive: 3 });
  });

  it('refuses work beyond the cap with 503 and a Retry-After, and frees slots as work ends', async () => {
    const hashing = createHashing(spyHasher(), 2);
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = hashing.withSlot(() => held);
    const second = hashing.withSlot(() => held);
    const refused = await hashing.withSlot(async () => 'ran').catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(AppError);
    expect(refused).toMatchObject({
      status: 503,
      code: 'service_busy',
      options: { retryAfterSeconds: 1 },
    });
    release();
    await Promise.all([first, second]);
    expect(await hashing.withSlot(async () => 'ran')).toBe('ran');
  });

  it('frees the slot when the work throws', async () => {
    const hashing = createHashing(spyHasher(), 1);
    await expect(
      hashing.withSlot(async () => {
        throw new TypeError('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await hashing.withSlot(async () => 'ran')).toBe('ran');
  });

  it('keeps the cap per instance, not per module', async () => {
    const a = createHashing(spyHasher(), 1);
    const b = createHashing(spyHasher(), 1);
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const inA = a.withSlot(() => held);
    expect(await b.withSlot(async () => 'ran')).toBe('ran');
    release();
    await inA;
  });
});
