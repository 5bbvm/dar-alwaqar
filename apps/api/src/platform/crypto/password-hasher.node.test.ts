// Cross-check against an independent implementation: Node's OpenSSL-backed argon2id must produce the
// same bytes as the wasm build at D-034's parameters (spike evidence for T0.5a, kept as a test).
import { argon2Sync } from 'node:crypto';
import { Argon2Type, Argon2Version } from '@phi-ag/argon2';
import initialize from '@phi-ag/argon2/node';
import { expect, it } from 'vitest';
import { PASSWORD_HASH_PARAMS } from './password-hasher.ts';

it("matches node:crypto argon2id at D-034's parameters", async () => {
  const argon2 = await initialize();
  const salt = new Uint8Array(16).map((_, index) => index);
  const password = 'كلمة-سر-تجريبية-123';
  const ours = argon2.hash(password, {
    ...PASSWORD_HASH_PARAMS,
    salt,
    type: Argon2Type.Argon2id,
    version: Argon2Version.Version13,
  });
  const reference = argon2Sync('argon2id', {
    message: Buffer.from(password, 'utf8'),
    nonce: salt,
    parallelism: PASSWORD_HASH_PARAMS.parallelism,
    tagLength: PASSWORD_HASH_PARAMS.hashLength,
    memory: PASSWORD_HASH_PARAMS.memoryCost,
    passes: PASSWORD_HASH_PARAMS.timeCost,
  });
  expect(Buffer.from(ours.hash).equals(reference)).toBe(true);
});
