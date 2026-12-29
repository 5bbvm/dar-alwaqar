// The second-factor gate and the pending resolver (T0.5b, design §1.2, R1, R5 S1), in workerd
// against the migrated D1: the decision table, the commit-time guard on the pending INSERT, the
// pending resolver's refusals, and the CASCADE from a pending row to the factors it staged.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { sha256Hex } from '../../../platform/crypto/digest.ts';
import { randomId } from '../../../platform/crypto/tokens.ts';
import { sql } from '../../../platform/db/sql.ts';
import { sharedDb } from '../../../testing/accounts-fixture.workerd.ts';
import { NO_DB_DEPS } from '../../../testing/deps.ts';
import { seedAccount, seedMfaState, seedPending } from '../../../testing/harness.ts';
import type { GateState } from '../repository.ts';
import { createSecondFactorGate, decideStep } from './gate.ts';
import { createPendingResolver } from './pending.ts';

const state = (phase: GateState['phase'], counts: Partial<GateState> = {}): GateState => ({
  phase,
  totp: 0,
  passkeys: 0,
  recoveryCodes: 0,
  enrolmentCodes: 0,
  ...counts,
});

describe('decideStep', () => {
  it('refuses without any MFA state, whatever the password-change flag', () => {
    expect(decideStep(null, true)).toEqual({ kind: 'refused' });
    expect(decideStep(null, false)).toEqual({ kind: 'refused' });
  });

  it('opens verify while active, listing confirmed factors and a code while codes remain', () => {
    expect(decideStep(state('active', { totp: 1, passkeys: 2, recoveryCodes: 3 }), false)).toEqual({
      kind: 'open',
      stage: 'verify',
      factors: ['totp', 'passkey', 'code'],
      phase: 'active',
    });
    expect(decideStep(state('active', { passkeys: 1 }), true)).toMatchObject({
      stage: 'verify',
      factors: ['passkey'],
    });
  });

  it('opens a code-only verify while recovering, never enroll', () => {
    for (const must of [true, false]) {
      expect(decideStep(state('recovering', { totp: 1, recoveryCodes: 1 }), must)).toEqual({
        kind: 'open',
        stage: 'verify',
        factors: ['code'],
        phase: 'recovering',
      });
    }
  });

  it('refuses a step nothing could complete: no factor and no code (fail closed)', () => {
    expect(decideStep(state('active'), false)).toEqual({ kind: 'refused' });
    expect(decideStep(state('recovering', { totp: 1, passkeys: 1 }), false)).toEqual({
      kind: 'refused',
    });
    expect(decideStep(state('recovering', { enrolmentCodes: 1 }), false)).toMatchObject({
      stage: 'verify',
      factors: ['code'],
    });
  });

  it('opens enroll only for the maintenance grant with the forced password change still owed', () => {
    expect(decideStep(state('awaiting_first_enrolment'), true)).toEqual({
      kind: 'open',
      stage: 'enroll',
      factors: ['totp', 'passkey'],
      phase: 'awaiting_first_enrolment',
    });
    expect(decideStep(state('awaiting_first_enrolment'), false)).toEqual({ kind: 'refused' });
  });
});

const admin = async () =>
  (await seedAccount(sharedDb, { passwordHash: 'unused', roles: ['admin'] })).personId;
const count = async (query: ReturnType<typeof sql>): Promise<number> =>
  (await sharedDb.first(query, z.object({ n: z.number() })))?.n ?? -1;

describe('the gate', () => {
  const gate = createSecondFactorGate({ ...NO_DB_DEPS, db: sharedDb });

  it('opens nothing when the phase changed between the read and the commit', async () => {
    const personId = await admin();
    await seedMfaState(sharedDb, personId, 'awaiting_first_enrolment');
    const start = await gate.begin({
      personId,
      mustChangePassword: true,
      presentedPendingToken: null,
      onlyIf: sql`1 = 1`,
      now: Date.now(),
    });
    if (start.kind !== 'pending') throw new Error('expected a pending step');
    // A peer reset (or anything else) moved the person on before the login batch ran.
    await sharedDb.run(
      sql`UPDATE mfa_state SET phase = 'recovering' WHERE person_id = ${personId}`,
    );
    const changes = await sharedDb.commit(start.statements);
    expect(changes[start.statements.indexOf(start.guarded)]).toBe(0);
    expect(
      await count(sql`SELECT count(*) AS n FROM mfa_pending WHERE person_id = ${personId}`),
    ).toBe(0);
  });

  it('returns a token whose hash is the stored key, and a lifetime in whole seconds', async () => {
    const personId = await admin();
    await seedMfaState(sharedDb, personId, 'recovering');
    await sharedDb.run(sql`INSERT INTO mfa_codes (id, person_id, kind, code_hmac, key_id, created_at, expires_at)
        VALUES (${randomId()}, ${personId}, 'enrolment', ${await sha256Hex(randomId())}, 'r1', 1, ${Date.now() + 1e8})`);
    const now = Date.now();
    const start = await gate.begin({
      personId,
      mustChangePassword: false,
      presentedPendingToken: null,
      onlyIf: sql`1 = 1`,
      now,
    });
    if (start.kind !== 'pending') throw new Error('expected a pending step');
    expect(start.maxAgeSeconds).toBe(600);
    await sharedDb.commit(start.statements);
    const stored = await sharedDb.first(
      sql`SELECT expires_at AS expiresAt FROM mfa_pending WHERE id_hash = ${await sha256Hex(start.token)}`,
      z.object({ expiresAt: z.number() }),
    );
    expect(stored?.expiresAt).toBe(now + 600_000);
  });

  it('builds the logout and password-change statements for one step and for all of them', async () => {
    const personId = await admin();
    const first = await seedPending(sharedDb, { personId, purpose: 'verify' });
    await seedPending(sharedDb, { personId, purpose: 'enroll' });
    await sharedDb.commit([await gate.endPending(first)]);
    expect(
      await count(sql`SELECT count(*) AS n FROM mfa_pending WHERE person_id = ${personId}`),
    ).toBe(1);
    await sharedDb.commit([gate.revokeAllPending(personId)]);
    expect(
      await count(sql`SELECT count(*) AS n FROM mfa_pending WHERE person_id = ${personId}`),
    ).toBe(0);
  });
});

describe('the pending resolver', () => {
  const resolver = createPendingResolver({ db: sharedDb });

  it('resolves a live step of an active admin to its person, purpose and key', async () => {
    const personId = await admin();
    const token = await seedPending(sharedDb, { personId, purpose: 'enroll' });
    const resolved = await resolver.resolve(token, Date.now());
    expect(resolved).toEqual({
      personId,
      purpose: 'enroll',
      pendingKey: await sha256Hex(token),
      expiresAt: expect.any(Number),
    });
  });

  it('refuses an unknown token, an expired step and a disabled account', async () => {
    expect(await resolver.resolve('F'.repeat(43), Date.now())).toBeNull();
    const personId = await admin();
    const token = await seedPending(sharedDb, {
      personId,
      purpose: 'verify',
      expiresAt: Date.now() + 1000,
    });
    expect(await resolver.resolve(token, Date.now() + 1000)).toBeNull();
    const disabled = await seedAccount(sharedDb, {
      passwordHash: 'unused',
      roles: ['admin'],
      status: 'disabled',
    });
    const dead = await seedPending(sharedDb, { personId: disabled.personId, purpose: 'verify' });
    expect(await resolver.resolve(dead, Date.now())).toBeNull();
  });
});

describe('staged factors belong to their pending row (design R3)', () => {
  it('are deleted with it: D1 enforces the ON DELETE CASCADE', async () => {
    const personId = await admin();
    const token = await seedPending(sharedDb, { personId, purpose: 'enroll' });
    const idHash = await sha256Hex(token);
    const now = Date.now();
    await sharedDb.commit([
      sql`INSERT INTO mfa_totp (id, person_id, key_id, iv, ciphertext, last_used_step, created_at, enrol_id_hash)
          VALUES (${randomId()}, ${personId}, 'k1', 'iv', 'staged', 0, ${now}, ${idHash})`,
      sql`INSERT INTO mfa_passkeys (id, person_id, credential_id, public_key, alg, sign_count, backup_eligible, backed_up, created_at, enrol_id_hash)
          VALUES (${randomId()}, ${personId}, ${`staged-${randomId()}`}, 'key', -7, 0, 0, 0, ${now}, ${idHash})`,
    ]);
    await sharedDb.run(sql`DELETE FROM mfa_pending WHERE id_hash = ${idHash}`);
    expect(await count(sql`SELECT count(*) AS n FROM mfa_totp WHERE person_id = ${personId}`)).toBe(
      0,
    );
    expect(
      await count(sql`SELECT count(*) AS n FROM mfa_passkeys WHERE person_id = ${personId}`),
    ).toBe(0);
  });

  it('refuses a staged factor that names no pending row, and a second confirmed TOTP', async () => {
    const personId = await admin();
    const now = Date.now();
    await expect(
      sharedDb.run(sql`INSERT INTO mfa_totp (id, person_id, key_id, iv, ciphertext, last_used_step, created_at, enrol_id_hash)
          VALUES (${randomId()}, ${personId}, 'k1', 'iv', 'orphan', 0, ${now}, ${'0'.repeat(64)})`),
    ).rejects.toThrow();
    const confirmed = () =>
      sharedDb.run(sql`INSERT INTO mfa_totp (id, person_id, key_id, iv, ciphertext, last_used_step, created_at, confirmed_at)
          VALUES (${randomId()}, ${personId}, 'k1', 'iv', 'ciphertext', 0, ${now}, ${now})`);
    await confirmed();
    await expect(confirmed()).rejects.toThrow();
  });

  it('refuses rows that break the 0005 integrity rules', async () => {
    const personId = await admin();
    const now = Date.now();
    const rejects = (statement: ReturnType<typeof sql>) =>
      expect(sharedDb.run(statement)).rejects.toThrow();
    await rejects(sql`INSERT INTO mfa_state (person_id, phase, activated_at, consecutive_failures, delay_until, window_started_at, window_failures, updated_at)
        VALUES (${personId}, 'active', NULL, 0, 0, ${now}, 0, ${now})`);
    await rejects(sql`INSERT INTO mfa_codes (id, person_id, kind, code_hmac, key_id, created_at, expires_at)
        VALUES (${randomId()}, ${personId}, 'recovery', ${'a'.repeat(64)}, 'r1', ${now}, ${now + 1})`);
    await rejects(sql`INSERT INTO mfa_codes (id, person_id, kind, code_hmac, key_id, created_at)
        VALUES (${randomId()}, ${personId}, 'enrolment', ${'a'.repeat(64)}, 'r1', ${now})`);
    await rejects(sql`INSERT INTO mfa_pending (id_hash, person_id, purpose, created_at, expires_at)
        VALUES (${'b'.repeat(64)}, ${personId}, 'verify', ${now}, ${now})`);
    await rejects(sql`INSERT INTO mfa_pending (id_hash, person_id, purpose, created_at, expires_at, challenge, challenge_expires_at)
        VALUES (${'c'.repeat(64)}, ${personId}, 'verify', ${now}, ${now + 10}, ${'A'.repeat(43)}, ${now + 11})`);
  });

  it('refuses a TOTP row that is neither staged nor confirmed, and a phase outside the list', async () => {
    const personId = await admin();
    const now = Date.now();
    await expect(
      sharedDb.run(sql`INSERT INTO mfa_totp (id, person_id, key_id, iv, ciphertext, last_used_step, created_at)
          VALUES (${randomId()}, ${personId}, 'k1', 'iv', 'neither', 0, ${now})`),
    ).rejects.toThrow();
    await expect(
      sharedDb.run(sql`INSERT INTO mfa_state (person_id, phase, consecutive_failures, delay_until, window_started_at, window_failures, updated_at)
          VALUES (${personId}, 'unknown', 0, 0, ${now}, 0, ${now})`),
    ).rejects.toThrow();
  });
});
