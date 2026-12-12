// The peer reset through the real routes (T0.5b, D-039.4, design R1), in workerd: another admin's
// sessions, steps, factors and codes end, MFA enters `recovering`, one 72-hour enrolment code is shown
// once, and the target re-enrols with their unchanged password and that code. Every refused target is
// the same 404, nothing is written for it, and a reset wins every race with the target's own flows.
// Synthetic data only.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { sql } from '../../platform/db/sql.ts';
import { declaredRoutes, routeKey } from '../../platform/http/define-route.ts';
import { withoutRequestFields } from '../../testing/access-matrix.ts';
import { createFixture, PASSWORD } from '../../testing/accounts-fixture.workerd.ts';
import { pendingTokenFrom, recordingDatabase, send } from '../../testing/harness.ts';
import {
  auditOf,
  bootstrappedAdmin,
  countRows,
  type EnrolledAdmin,
  enrolledAdmin,
  enrolPasskey,
  enrolTotp,
  mfaStateOf,
  openStep,
  totpCode,
} from '../../testing/mfa-fixture.workerd.ts';
import { createSoftAuthenticator } from '../../testing/webauthn-authenticator.ts';
import { peerResetRoute } from './routes.ts';

const fx = createFixture();
const NEW_PASSWORD = 'bright lantern garden';

async function json(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

/**
 * An enrolled admin past the bootstrap's forced password change (the password itself is unchanged,
 * so the fixture's PASSWORD still signs in).
 */
async function admin(): Promise<EnrolledAdmin> {
  const enrolled = await enrolledAdmin(fx);
  await fx.db.run(
    sql`UPDATE accounts SET must_change_password = 0 WHERE person_id = ${enrolled.account.personId}`,
  );
  return enrolled;
}

const reset = (peer: EnrolledAdmin, personId: string) =>
  send(fx.app, '/api/admin/mfa/reset', { body: { personId }, token: peer.token });

const useCode = (pendingToken: string, code: string) =>
  send(fx.app, '/api/auth/mfa/code', { body: { code }, pendingToken });

const CODE_FORMAT = /^[0-9A-HJKMNP-TV-Z]{5}(?:-[0-9A-HJKMNP-TV-Z]{5}){3}-[0-9A-HJKMNP-TV-Z]{6}$/;

const CodeRow = z.object({ kind: z.string(), expires_at: z.number().nullable() });
const codesOf = (personId: string) =>
  fx.db.all(sql`SELECT kind, expires_at FROM mfa_codes WHERE person_id = ${personId}`, CodeRow);

describe('a peer reset', () => {
  it("ends the admin's sessions, steps, factors and codes, and hands over one enrolment code", async () => {
    const peer = await admin();
    const target = await admin();
    const { personId } = target.account;
    await openStep(fx, target.account);
    const before = Date.now();

    const response = await reset(peer, personId);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const body = await json(response);
    expect(String(body['enrolmentCode'])).toMatch(CODE_FORMAT);
    expect(Number(body['expiresAt'])).toBeGreaterThanOrEqual(before + 72 * 3_600_000);
    expect(Number(body['expiresAt'])).toBeLessThanOrEqual(Date.now() + 72 * 3_600_000);

    expect((await send(fx.app, '/api/auth/me', { token: target.token })).status).toBe(401);
    for (const table of ['sessions', 'mfa_pending', 'mfa_totp', 'mfa_passkeys'] as const) {
      expect(await countRows(fx.db, table, personId), table).toBe(0);
    }
    expect(await codesOf(personId)).toEqual([
      { kind: 'enrolment', expires_at: Number(body['expiresAt']) },
    ]);
    expect(await mfaStateOf(fx.db, personId)).toMatchObject({ phase: 'recovering' });
    const audit = (await auditOf(fx.db, personId)).filter(
      (row) => row.action === 'mfa.reset_by_peer',
    );
    expect(audit).toEqual([
      { action: 'mfa.reset_by_peer', actor_id: peer.account.personId, details: '{}' },
    ]);
    // The peer's own sessions and MFA are untouched.
    expect((await send(fx.app, '/api/auth/me', { token: peer.token })).status).toBe(200);
  });

  it('lets the admin re-enrol with their unchanged password and the code, once', async () => {
    const peer = await admin();
    const target = await admin();
    const code = String((await json(await reset(peer, target.account.personId)))['enrolmentCode']);

    const login = await fx.login(target.account.loginCode, PASSWORD);
    expect(login.status).toBe(202);
    expect(await json(login)).toEqual({ stage: 'verify', factors: ['code'] });
    const opened = await useCode(pendingTokenFrom(login) ?? '', code);
    expect(opened.status).toBe(202);
    const step = pendingTokenFrom(opened) ?? '';
    await enrolTotp(fx, step);
    const completed = await enrolPasskey(fx, step, await createSoftAuthenticator());
    expect((await json(completed))['stage']).toBe('complete');
    expect(await mfaStateOf(fx.db, target.account.personId)).toMatchObject({ phase: 'active' });
    // Used up.
    expect((await useCode(await openStep(fx, target.account), code)).status).toBe(401);
  });

  it('gives one identical 404 for an unknown person, a non-admin, a disabled admin and oneself', async () => {
    const peer = await admin();
    const student = await fx.account({ roles: ['student'] });
    const disabled = await admin();
    await fx.db.run(
      sql`UPDATE accounts SET status = 'disabled' WHERE person_id = ${disabled.account.personId}`,
    );
    const auditBefore = await countRows(fx.db, 'audit_log', peer.account.personId);
    const bodies: unknown[] = [];
    for (const personId of [
      '0123456789abcdef0123456789abcdef',
      student.personId,
      disabled.account.personId,
      peer.account.personId,
    ]) {
      const response = await reset(peer, personId);
      expect(response.status, personId).toBe(404);
      bodies.push(withoutRequestFields(await response.json()));
    }
    expect(new Set(bodies.map((body) => JSON.stringify(body))).size).toBe(1);
    expect(bodies[0]).toMatchObject({ code: 'not_found' });
    // Nothing was written for any of them.
    expect(await mfaStateOf(fx.db, disabled.account.personId)).toMatchObject({ phase: 'active' });
    expect(await countRows(fx.db, 'mfa_passkeys', disabled.account.personId)).toBe(1);
    expect(await mfaStateOf(fx.db, peer.account.personId)).toMatchObject({ phase: 'active' });
    expect(await countRows(fx.db, 'audit_log', peer.account.personId)).toBe(auditBefore);
    expect(await mfaStateOf(fx.db, student.personId)).toBeNull();
  });

  it('refuses a malformed person ID before any work', async () => {
    const peer = await admin();
    expect((await reset(peer, 'not-an-id')).status).toBe(400);
  });

  it('needs the same recent re-authentication as a password change', () => {
    const declared = declaredRoutes().get(routeKey(peerResetRoute.method, peerResetRoute.path));
    const password = declaredRoutes().get('POST /api/auth/password');
    expect(password).toMatchObject({ reauthWithinMs: 5 * 60_000 });
    expect(declared).toMatchObject({
      access: 'authenticated',
      reauthWithinMs: password?.access === 'authenticated' ? password.reauthWithinMs : -1,
    });
  });

  it('grants an admin with no MFA state, and one awaiting first enrolment, the code path', async () => {
    const peer = await admin();
    const bare = await fx.account({ roles: ['admin'] });
    expect((await reset(peer, bare.personId)).status).toBe(200);
    expect(await mfaStateOf(fx.db, bare.personId)).toEqual({
      phase: 'recovering',
      activated_at: null,
      consecutive_failures: 0,
      delay_until: 0,
      window_failures: 0,
      alerted_at: null,
    });
    const fresh = await bootstrappedAdmin(fx);
    expect((await reset(peer, fresh.personId)).status).toBe(200);
    expect(await mfaStateOf(fx.db, fresh.personId)).toMatchObject({ phase: 'recovering' });
  });

  it('clears the delay but keeps the alert window (D-096)', async () => {
    const peer = await admin();
    const target = await admin();
    const { personId } = target.account;
    const alertedAt = Date.now() - 1000;
    await fx.db.run(
      sql`UPDATE mfa_state SET consecutive_failures = 5, delay_until = ${Date.now() + 3_600_000},
                               window_failures = 7, alerted_at = ${alertedAt}
          WHERE person_id = ${personId}`,
    );
    expect((await reset(peer, personId)).status).toBe(200);
    expect(await mfaStateOf(fx.db, personId)).toMatchObject({
      consecutive_failures: 0,
      delay_until: 0,
      window_failures: 7,
      alerted_at: alertedAt,
    });
  });

  it('keeps only the latest code: a second reset ends the first', async () => {
    const peer = await admin();
    const target = await admin();
    const first = String((await json(await reset(peer, target.account.personId)))['enrolmentCode']);
    const second = String(
      (await json(await reset(peer, target.account.personId)))['enrolmentCode'],
    );
    expect((await useCode(await openStep(fx, target.account), first)).status).toBe(401);
    expect((await useCode(await openStep(fx, target.account), second)).status).toBe(202);
  });

  it('applies both of two parallel resets in turn: two entries, one valid code', async () => {
    const [one, two] = [await admin(), await admin()];
    const target = await admin();
    const responses = await Promise.all([
      reset(one, target.account.personId),
      reset(two, target.account.personId),
    ]);
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    expect(await codesOf(target.account.personId)).toHaveLength(1);
    const entries = (await auditOf(fx.db, target.account.personId)).filter(
      (row) => row.action === 'mfa.reset_by_peer',
    );
    expect(entries).toHaveLength(2);
  });

  it('logs the reset, never the code', async () => {
    const peer = await admin();
    const target = await admin();
    const before = fx.lines.length;
    const code = String((await json(await reset(peer, target.account.personId)))['enrolmentCode']);
    const logged = fx.lines.slice(before);
    expect(logged.join('\n')).not.toContain(code);
    expect(logged.join('\n')).not.toContain(code.replaceAll('-', ''));
    expect(logged.map((line) => JSON.parse(line) as Record<string, unknown>)).toContainEqual(
      expect.objectContaining({
        event: 'auth.mfa_reset_by_peer',
        actorId: peer.account.personId,
        personId: target.account.personId,
      }),
    );
  });
});

describe('a peer reset racing the admin’s own flows (design R2)', () => {
  it('leaves no session whichever of a reset and a TOTP login commits first', async () => {
    const peer = await admin();
    const target = await admin();
    const { personId } = target.account;
    await fx.db.run(sql`DELETE FROM sessions WHERE person_id = ${personId}`);
    const pendingToken = await openStep(fx, target.account);
    const code = await totpCode(target.secret, 1);
    const [login, done] = await Promise.all([
      send(fx.app, '/api/auth/mfa/totp', { body: { code }, pendingToken }),
      reset(peer, personId),
    ]);
    expect(done.status).toBe(200);
    expect([200, 401]).toContain(login.status);
    expect(await countRows(fx.db, 'sessions', personId)).toBe(0);
    expect(await mfaStateOf(fx.db, personId)).toMatchObject({ phase: 'recovering' });
  });

  it('ends a code use and an enrolment in progress: the old step completes nothing', async () => {
    const peer = await admin();
    const target = await admin();
    const { personId } = target.account;
    // The admin is mid-way through re-enrolling after a recovery.
    const opened = await useCode(await openStep(fx, target.account), target.recoveryCodes[0] ?? '');
    const step = pendingTokenFrom(opened) ?? '';
    await enrolTotp(fx, step);
    expect((await reset(peer, personId)).status).toBe(200);
    expect(await countRows(fx.db, 'mfa_totp', personId)).toBe(0);
    const finished = await send(fx.app, '/api/auth/mfa/enroll/passkey/options', {
      method: 'POST',
      pendingToken: step,
    });
    expect(finished.status).toBe(401);
    expect(await countRows(fx.db, 'sessions', personId)).toBe(0);
    // The recovery codes went with the reset too.
    expect(
      (await useCode(await openStep(fx, target.account), target.recoveryCodes[1] ?? '')).status,
    ).toBe(401);
  });

  it('ends a password change that was hashing when the reset committed (D-096)', async () => {
    const peer = await admin();
    const target = await admin();
    const { personId } = target.account;
    let done: Response | null = null;
    fx.spy.beforeHash = async () => {
      fx.spy.beforeHash = null;
      done = await reset(peer, personId);
    };
    const change = await send(fx.app, '/api/auth/password', {
      body: { newPassword: NEW_PASSWORD },
      token: target.token,
    });
    expect((done as Response | null)?.status).toBe(200);
    expect(change.status).toBe(401);
    expect(await countRows(fx.db, 'sessions', personId)).toBe(0);
    // The password did not change.
    expect((await fx.login(target.account.loginCode, PASSWORD)).status).toBe(202);
  });

  it('refuses a target that lost the admin role, without a read the batch could race', async () => {
    const peer = await admin();
    const target = await admin();
    await fx.db.commit([
      sql`INSERT INTO account_roles (person_id, role) VALUES (${target.account.personId}, 'teacher')`,
      sql`DELETE FROM account_roles WHERE person_id = ${target.account.personId} AND role = 'admin'`,
    ]);
    expect((await reset(peer, target.account.personId)).status).toBe(404);
    expect(await mfaStateOf(fx.db, target.account.personId)).toMatchObject({ phase: 'active' });
  });
});

describe('a peer reset under contention and its statement budget (design §6)', () => {
  it('lets exactly one of two admins resetting each other win: the winner ends the other', async () => {
    const [one, two] = [await admin(), await admin()];
    const responses = await Promise.all([
      reset(one, two.account.personId),
      reset(two, one.account.personId),
    ]);
    const statuses = responses.map((response) => response.status).sort();
    // The loser's batch finds its own session gone (D-096 review fix 1): 404 (or 401 when its
    // session was already gone at the session check), never a second reset.
    expect(statuses[0]).toBe(200);
    expect([401, 404]).toContain(statuses[1]);
    const phases = [
      (await mfaStateOf(fx.db, one.account.personId))?.phase,
      (await mfaStateOf(fx.db, two.account.personId))?.phase,
    ].sort();
    expect(phases).toEqual(['active', 'recovering']);
  });

  it('leaves only the new enrolment code whichever of a reset and a code use commits first', async () => {
    const peer = await admin();
    const target = await admin();
    const { personId } = target.account;
    const pendingToken = await openStep(fx, target.account);
    const [used, done] = await Promise.all([
      useCode(pendingToken, target.recoveryCodes[0] ?? ''),
      reset(peer, personId),
    ]);
    expect(done.status).toBe(200);
    expect([202, 401]).toContain(used.status);
    expect(await codesOf(personId)).toEqual([expect.objectContaining({ kind: 'enrolment' })]);
    expect(await countRows(fx.db, 'sessions', personId)).toBe(0);
    expect(await mfaStateOf(fx.db, personId)).toMatchObject({ phase: 'recovering' });
    // A step the code use opened is gone with the reset.
    const step = pendingTokenFrom(used);
    if (step !== null) {
      const next = await send(fx.app, '/api/auth/mfa/enroll/totp/options', {
        method: 'POST',
        pendingToken: step,
      });
      expect(next.status).toBe(401);
    }
  });

  it('reads the session and writes in one batch, with no read of the target', async () => {
    const recorder = recordingDatabase(fx.db);
    const recorded = createFixture(undefined, [], { appDb: recorder.db });
    const peer = await admin();
    const target = await admin();
    recorder.reads.length = 0;
    recorder.writes.length = 0;
    const response = await send(recorded.app, '/api/admin/mfa/reset', {
      body: { personId: target.account.personId },
      token: peer.token,
    });
    expect(response.status).toBe(200);
    // The session (1); one batch: the audit entry, the sessions, and the reset's six statements
    // (steps, TOTP, passkeys and codes deleted, the state upserted, the enrolment code inserted).
    expect({ reads: recorder.reads.length, writes: recorder.writes.length }).toEqual({
      reads: 1,
      writes: 8,
    });
  });
});
