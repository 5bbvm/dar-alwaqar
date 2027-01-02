// The push through the real routes (T3.2, D-143), in workerd: which change reaches whose phone, when, and what each
// answer of a push service does. The push services are played by the test, and the clock is fixed. Synthetic data only.
import { centerTime } from '@dar-alwaqar/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { randomId } from '../../platform/crypto/tokens.ts';
import { sql } from '../../platform/db/sql.ts';
import type { Principal } from '../../platform/http/principal.ts';
import { NO_ERROR_COUNTER } from '../../platform/observability/error-counter.ts';
import { createLogger } from '../../platform/observability/logger.ts';
import type { PushOutcome, PushTransport } from '../../platform/push/transport.ts';
import { createFixture, TEST_ACCOUNTS } from '../../testing/accounts-fixture.workerd.ts';
import { seedSession, send } from '../../testing/harness.ts';
import { EXPIRES_AFTER_MS, MAX_PHONES } from './model.ts';
import { deliverDue, LAST_CLAIM_AFTER_MS, LEASE_MS, PHONES_PER_CLAIM } from './service/deliver.ts';
import { createPushJob } from './service/job.ts';
import { registerPhone } from './service/phones.ts';

const KEY_ID = 'synthetic';
let calls: string[] = [];
let answer: (endpoint: string) => PushOutcome | Promise<PushOutcome>;
const push: PushTransport = {
  identity: async () => ({ publicKey: 'public', keyId: KEY_ID }),
  send: async (endpoint) => {
    calls.push(endpoint);
    return answer(endpoint);
  },
};
const fx = createFixture(TEST_ACCOUNTS, [], { push });
const { db } = fx;
const deps = { db, push, errors: NO_ERROR_COUNTER };
let lines: string[] = [];
const scope = {
  logger: createLogger({ minLevel: 'info', sink: (_level, line) => lines.push(line) }),
};
const events = () => lines.map((line) => JSON.parse(line) as Record<string, unknown>);

/** A Monday. The class is at 16:00 to 17:30, and it is 16:20. */
const TODAY = '2027-01-04';
const [START, END] = [960, 1050];
const NOW = centerTime(TODAY, START + 20);
const MINUTE = 60_000;
const at = (n: number | string) => `https://fcm.googleapis.com/fcm/send/${n}`;

let teacher = '';
let adminId = '';
let admin = '';
let sectionId = '';
let child = '';
let parentId = '';
let parent = '';

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  [calls, lines] = [[], []];
  answer = () => ({ kind: 'sent' });
  await db.commit([sql`DELETE FROM push_subscriptions`, sql`DELETE FROM notifications`]);
  const teacherId = (await fx.account({ roles: ['teacher'] })).personId;
  teacher = await seedSession(db, { personId: teacherId, role: 'teacher' });
  adminId = (await fx.account({ roles: ['admin'] })).personId;
  admin = await seedSession(db, { personId: adminId, role: 'admin' });
  [sectionId, child] = [randomId(), randomId()];
  parentId = (await fx.account({ roles: ['parent'] })).personId;
  parent = await seedSession(db, { personId: parentId, role: 'parent' });
  await db.commit([
    sql`INSERT INTO sections (id, name, gender, status, version, created_at, updated_at)
        VALUES (${sectionId}, ${`Synthetic ${sectionId}`}, 'male', 'active', 1, 1, 1)`,
    sql`INSERT INTO section_teachers (section_id, teacher_id, created_at) VALUES (${sectionId}, ${teacherId}, 1)`,
    sql`INSERT INTO class_sessions VALUES (${randomId()}, ${sectionId}, ${TODAY}, ${START}, ${END},
          'extra', 'open', NULL, 1, 1)`,
    sql`INSERT INTO people (id, full_name, gender, status, created_at, updated_at)
        VALUES (${child}, 'Synthetic Child', 'male', 'active', 1, 1)`,
    sql`INSERT INTO students (person_id, created_at) VALUES (${child}, 1)`,
    sql`INSERT INTO enrollments (id, student_id, section_id, starts_on, ends_on, created_at, ended_at)
        VALUES (${randomId()}, ${child}, ${sectionId}, '2026-12-01', NULL, 1, NULL)`,
    sql`INSERT INTO guardianships VALUES (${child}, ${parentId}, 1)`,
  ]);
});
afterEach(() => {
  vi.useRealTimers();
});

const register = async (endpoint: string, token = parent, publicKey = 'public'): Promise<number> =>
  (
    await send(fx.app, '/api/push/subscriptions', {
      method: 'POST',
      token,
      body: { endpoint, publicKey },
    })
  ).status;
const forget = async (endpoint: string, token = parent): Promise<number> =>
  (await send(fx.app, '/api/push/subscriptions', { method: 'DELETE', token, body: { endpoint } }))
    .status;
const PATH = () => `/class-sessions/${sectionId}/${TODAY}/${START}`;

let answered: () => void = () => undefined;
/** The request, and then whatever it left to do after its answer. */
async function withContext(path: string, token: string, method: string, body: object) {
  const left: Promise<unknown>[] = [];
  const context = {
    waitUntil: (work: Promise<unknown>) => void left.push(work),
    passThroughOnException: () => undefined,
    props: {},
  };
  const response = await fx.app.request(
    path,
    {
      method,
      headers: {
        Origin: fx.config.appOrigin,
        'Content-Type': 'application/json',
        Cookie: `__Host-session=${token}`,
      },
      body: JSON.stringify(body),
    },
    {},
    context as unknown as ExecutionContext,
  );
  answered();
  await Promise.all(left);
  return response.status;
}
async function submit(status: string | null = 'absent') {
  const list = await send(fx.app, `/api/teacher${PATH()}`, { token: teacher });
  const { rosterHash } = (await list.json()) as { rosterHash: string };
  return withContext(`/api/teacher${PATH()}/attendance`, teacher, 'PUT', {
    rosterHash,
    exceptions: status === null ? [] : [{ studentId: child, status }],
  });
}
const correct = (to: string, version: number) =>
  withContext(`/api/admin${PATH()}/attendance/${child}`, admin, 'PATCH', { status: to, version });
const evaluate = async (version: number | null, token = teacher, role = 'teacher') =>
  (
    await send(fx.app, `/api/${role}${PATH()}/evaluations/${child}`, {
      method: 'PUT',
      token,
      body: {
        memorization: (version ?? 0) + 1,
        tajweed: null,
        behavior: null,
        note: null,
        version,
      },
    })
  ).status;
const run = () => createPushJob(deps).run(scope as never, Date.now());

const Phone = z.object({
  person: z.string(),
  endpoint: z.string(),
  failures: z.number(),
  blocked: z.number(),
});
const phones = () =>
  db.all(
    sql`SELECT person_id AS person, endpoint, failures, blocked_until AS blocked
        FROM push_subscriptions ORDER BY endpoint`,
    Phone,
  );
const waiting = async () =>
  (
    await db.all(
      sql`SELECT not_before AS due FROM push_outbox ORDER BY not_before`,
      z.object({ due: z.number() }),
    )
  ).map(({ due }) => due);
/** Pushes that are due, one phone each. */
const plant = (count: number, due = NOW) =>
  db.commit(
    Array.from({ length: count }, (_, n) => {
      const id = randomId();
      return [
        sql`INSERT INTO push_subscriptions (id, person_id, endpoint, vapid_key_id, registered_at)
            VALUES (${id}, ${parentId}, ${at(n)}, ${KEY_ID}, 1)`,
        sql`INSERT INTO push_outbox (subscription_id, not_before) VALUES (${id}, ${due})`,
      ];
    }).flat(),
  );

describe('the phones', () => {
  it('registers one, again without a second row, and forgets only the caller’s own', async () => {
    expect(await register(at(1))).toBe(204);
    expect(await register(at(1))).toBe(204);
    expect(await phones()).toMatchObject([{ person: parentId, endpoint: at(1) }]);
    expect(await forget(at(1), teacher)).toBe(204);
    expect(await phones()).toHaveLength(1);
    expect(await forget(at(1))).toBe(204);
    expect(await phones()).toEqual([]);
  });

  it('refuses an address outside the list, and never repeats one', async () => {
    const answered = await send(fx.app, '/api/push/subscriptions', {
      method: 'POST',
      token: parent,
      body: { endpoint: 'https://push.apple.com.evil.example/secret', publicKey: 'public' },
    });
    expect(answered.status).toBe(422);
    expect(await answered.text()).not.toContain('evil');
    expect(await phones()).toEqual([]);
    expect(fx.lines.join('\n')).not.toContain('evil.example');
  });

  it('refuses an address that was made with another key, and keeps what it had', async () => {
    await register(at(1));
    expect(await register(at(1), parent, 'older')).toBe(409);
    expect(await register(at(2), parent, 'older')).toBe(409);
    expect((await phones()).map(({ endpoint }) => endpoint)).toEqual([at(1)]);
  });

  it('moves a phone to whoever signs in on it, without what waited for the other', async () => {
    await plant(1);
    expect(await register(at(0), teacher)).toBe(204);
    expect(await phones()).toHaveLength(1);
    expect((await phones())[0]?.person).not.toBe(parentId);
    expect(await waiting()).toEqual([]);
  });

  it('keeps five of a person: the one opened longest ago goes', async () => {
    await register(at('teacher'), teacher);
    for (let n = 0; n < MAX_PHONES; n += 1) {
      vi.setSystemTime(NOW + n);
      await register(at(n));
    }
    // The first one is opened again, and then a sixth is added.
    vi.setSystemTime(NOW + MAX_PHONES);
    await register(at(0));
    vi.setSystemTime(NOW + MAX_PHONES + 1);
    await register(at(MAX_PHONES));
    expect((await phones()).map(({ endpoint }) => endpoint)).toEqual(
      [0, 2, 3, 4, 5, 'teacher'].map(at),
    );
  });

  it('registers nothing for a session that ended while the request was on its way', async () => {
    await plant(1);
    const ended = {
      personId: adminId,
      activeRole: 'admin',
      sessionKey: 'f'.repeat(64),
    } as Principal;
    await expect(
      registerPhone(deps, ended, { endpoint: at(0), publicKey: 'public' }),
    ).rejects.toMatchObject({ status: 401 });
    await expect(
      registerPhone(deps, ended, { endpoint: at(9), publicKey: 'public' }),
    ).rejects.toMatchObject({ status: 401 });
    expect(await phones()).toMatchObject([{ person: parentId, endpoint: at(0) }]);
  });

  it('gives the public key to everyone signed in', async () => {
    const key = await send(fx.app, '/api/push/key', { token: parent });
    expect(await key.json()).toEqual({ publicKey: 'public' });
    expect((await send(fx.app, '/api/push/key')).status).toBe(401);
  });

  it('ends with a new password and with a disabled account, and not with a new session', async () => {
    const account = await fx.account({ roles: ['parent'] });
    const token = await fx.signIn(account);
    await register(at(1), token);
    await register(at(2));
    await send(fx.app, '/api/auth/logout', { method: 'POST', token, body: {} });
    expect(await phones()).toHaveLength(2);
    const again = await fx.signIn(account);
    const changed = await send(fx.app, '/api/auth/password', {
      method: 'POST',
      token: again,
      body: { newPassword: 'other quiet river stones' },
    });
    expect(changed.ok).toBe(true);
    expect((await phones()).map(({ endpoint }) => endpoint)).toEqual([at(2)]);
    await db.commit([
      sql`UPDATE accounts SET status = 'disabled' WHERE person_id = ${parentId}`,
      sql`UPDATE accounts SET updated_at = 2 WHERE person_id = ${account.personId}`,
    ]);
    expect(await phones()).toEqual([]);
  });
});

describe('which change is pushed', () => {
  beforeEach(async () => {
    await register(at(1));
    await register(at(2));
  });

  it('tells every phone of the parent of an absence, after the teacher has the answer', async () => {
    // No push service answers before the teacher has theirs.
    const waits = new Promise<void>((done) => {
      answered = done;
    });
    answer = async () => {
      await waits;
      return { kind: 'sent' };
    };
    expect(await submit()).toBe(200);
    expect(calls.sort()).toEqual([at(1), at(2)]);
    expect(await waiting()).toEqual([]);
  });

  it('is silent when the child is present, and tells of a correction', async () => {
    await submit(null);
    expect(calls).toEqual([]);
    expect(await waiting()).toEqual([]);
    vi.setSystemTime(NOW + 1);
    expect(await correct('late', 1)).toBe(200);
    expect(calls).toHaveLength(2);
  });

  it('sends one push for an evaluation, when its notice is due, however often it is saved', async () => {
    await submit(null);
    await evaluate(null);
    vi.setSystemTime(NOW + MINUTE);
    await evaluate(1);
    expect(await waiting()).toEqual([NOW + 10 * MINUTE, NOW + 10 * MINUTE]);
    vi.setSystemTime(NOW + 10 * MINUTE - 1);
    await run();
    expect(calls).toEqual([]);
    vi.setSystemTime(NOW + 10 * MINUTE);
    await run();
    expect(calls).toHaveLength(2);
    expect(events()).toContainEqual(
      expect.objectContaining({ event: 'push.delivered', sent: 2, gone: 0, failed: 0 }),
    );
  });

  it('is silent from 48 hours after the class, while the inbox still gets the notice', async () => {
    await submit(null);
    const end = centerTime(TODAY, END) + 48 * 60 * MINUTE;
    vi.setSystemTime(end - 1);
    admin = await seedSession(db, { personId: adminId, role: 'admin' });
    expect(await correct('late', 1)).toBe(200);
    expect(calls).toHaveLength(2);
    vi.setSystemTime(end);
    await correct('absent', 2);
    await correct('late', 3);
    expect(await evaluate(null, admin, 'admin')).toBe(200);
    expect(calls).toHaveLength(2);
    expect(await waiting()).toEqual([]);
    const kinds = await db.all(
      sql`SELECT kind FROM notifications WHERE created_at = ${end}`,
      z.object({ kind: z.string() }),
    );
    expect(kinds.map(({ kind }) => kind).sort()).toEqual([
      'corrected_absent',
      'corrected_late',
      'evaluation',
    ]);
  });

  it('sends once more for a correction made while the first push is on its way', async () => {
    await forget(at(2));
    let nested: Promise<number> | undefined;
    answer = async () => {
      // In the same millisecond, so it is due at the very same time.
      nested ??= correct('late', 1);
      answer = () => ({ kind: 'sent' });
      await nested;
      return { kind: 'sent' };
    };
    await submit();
    expect(await nested).toBe(200);
    expect(calls).toEqual([at(1), at(1)]);
    expect(await waiting()).toEqual([]);
  });

  it('tells only the parents of the child that was corrected, not the whole class again', async () => {
    const [other, otherParent] = [randomId(), (await fx.account({ roles: ['parent'] })).personId];
    await db.commit([
      sql`INSERT INTO people (id, full_name, gender, status, created_at, updated_at)
          VALUES (${other}, 'Synthetic Other', 'male', 'active', 1, 1)`,
      sql`INSERT INTO students (person_id, created_at) VALUES (${other}, 1)`,
      sql`INSERT INTO enrollments (id, student_id, section_id, starts_on, ends_on, created_at, ended_at)
          VALUES (${randomId()}, ${other}, ${sectionId}, '2026-12-01', NULL, 1, NULL)`,
      sql`INSERT INTO guardianships VALUES (${other}, ${otherParent}, 1)`,
    ]);
    await submit();
    await register(at('other'), await seedSession(db, { personId: otherParent, role: 'parent' }));
    // Their child was absent from the start.
    await db.commit([
      sql`UPDATE notifications SET kind = 'absent' WHERE person_id = ${otherParent}`,
    ]);
    calls = [];
    vi.setSystemTime(NOW + 1);
    expect(await correct('late', 1)).toBe(200);
    expect(calls.sort()).toEqual([at(1), at(2)]);
  });

  it('reaches nobody who is not the child’s parent', async () => {
    await register(at('stranger'), teacher);
    await submit();
    expect(calls).not.toContain(at('stranger'));
  });
});

describe('the delivery', () => {
  it('sends one push for everything that is due for a phone', async () => {
    await plant(1);
    await db.commit([
      sql`INSERT INTO push_outbox (subscription_id, not_before)
          SELECT id, ${NOW - 1} FROM push_subscriptions`,
    ]);
    await run();
    expect(calls).toEqual([at(0)]);
    expect(await waiting()).toEqual([]);
  });

  it('keeps one that is added while another is on its way, also in the same moment', async () => {
    for (const due of [NOW, NOW + 1]) {
      await db.commit([sql`DELETE FROM push_subscriptions`]);
      await plant(1);
      answer = async () => {
        await db.commit([
          sql`INSERT INTO push_outbox (subscription_id, not_before)
              SELECT id, ${due} FROM push_subscriptions WHERE true
              ON CONFLICT (subscription_id, not_before) DO UPDATE SET claim = NULL, claimed_until = NULL`,
        ]);
        answer = () => ({ kind: 'sent' });
        return { kind: 'sent' };
      };
      await deliverDue(deps, scope, { phones: 1 });
      expect(await waiting()).toEqual([due]);
    }
  });

  it('never sends the same one twice from two runs, and takes over from one that died', async () => {
    await plant(3);
    await Promise.all([run(), run()]);
    expect(calls.sort()).toEqual([0, 1, 2].map(at));
    await db.commit([sql`DELETE FROM push_subscriptions`]);
    calls = [];
    await plant(1);
    await db.commit([
      sql`UPDATE push_outbox SET claim = 'dead', claimed_until = ${NOW + LEASE_MS}`,
    ]);
    await run();
    expect(calls).toEqual([]);
    vi.setSystemTime(NOW + LEASE_MS);
    await run();
    expect(calls).toEqual([at(0)]);
  });

  it('passes over the phones that another run is sending to', async () => {
    await plant(PHONES_PER_CLAIM + 1);
    await db.commit([
      sql`UPDATE push_outbox SET claim = 'other', claimed_until = ${NOW + LEASE_MS}, not_before = ${NOW - 1}
          WHERE subscription_id IN (SELECT id FROM push_subscriptions WHERE endpoint <> ${at(0)})`,
      // And something newer waits for one of them.
      sql`INSERT INTO push_outbox (subscription_id, not_before)
          SELECT id, ${NOW} FROM push_subscriptions WHERE endpoint = ${at(1)}`,
    ]);
    await run();
    expect(calls.sort()).toEqual([at(0), at(1)]);
    // What the other run holds is still its own.
    expect(await waiting()).toEqual(Array.from({ length: PHONES_PER_CLAIM }, () => NOW - 1));
  });

  it('deletes a phone that is gone, and tries the others again later', async () => {
    await plant(3);
    answer = (endpoint) => {
      if (endpoint === at(0)) return { kind: 'gone' };
      const retryAfterMs = endpoint === at(1) ? 30 * MINUTE : null;
      return { kind: 'failed', status: 429, retryAfterMs };
    };
    await run();
    // A service that is busy is no fault of ours.
    expect(events().map(({ event }) => event)).not.toContain('push.refused');
    expect(await phones()).toMatchObject([
      { endpoint: at(1), failures: 1, blocked: NOW + 30 * MINUTE },
      { endpoint: at(2), failures: 1, blocked: NOW + 5 * MINUTE },
    ]);
    calls = [];
    vi.setSystemTime(NOW + 5 * MINUTE);
    await run();
    expect(calls).toEqual([at(2)]);
    expect((await phones())[1]).toMatchObject({ failures: 2, blocked: NOW + 15 * MINUTE });
    vi.setSystemTime(NOW + 30 * MINUTE);
    answer = () => ({ kind: 'sent' });
    await run();
    expect(await waiting()).toEqual([]);
    expect(await phones()).toMatchObject([
      { failures: 0, blocked: 0 },
      { failures: 0, blocked: 0 },
    ]);
  });

  it('gives up after twelve hours', async () => {
    await plant(1);
    vi.setSystemTime(NOW + EXPIRES_AFTER_MS);
    await run();
    expect([calls, await waiting()]).toEqual([[], []]);
    expect(await phones()).toHaveLength(1);
  });

  it('leaves a phone that is tied to another key', async () => {
    await plant(1);
    await db.commit([sql`UPDATE push_subscriptions SET vapid_key_id = 'older'`]);
    await run();
    expect(calls).toEqual([]);
  });

  it('takes a few phones at a time, and starts none after its time', async () => {
    await plant(PHONES_PER_CLAIM * 2 + 1);
    let clock = NOW;
    answer = () => {
      clock += Math.ceil(LAST_CLAIM_AFTER_MS / PHONES_PER_CLAIM);
      return { kind: 'sent' };
    };
    await deliverDue(deps, scope, { clock: () => clock });
    expect(calls).toHaveLength(PHONES_PER_CLAIM);
    await deliverDue(deps, scope, { phones: 5 });
    expect(calls).toHaveLength(PHONES_PER_CLAIM + 5);
  });

  it('says that a push service refuses our key, and logs no address', async () => {
    await plant(2);
    answer = () => ({ kind: 'failed', status: 403, retryAfterMs: null });
    const counted: string[] = [];
    const errors = { count: (source: string, kind: string) => counted.push(`${source} ${kind}`) };
    await deliverDue({ ...deps, errors }, scope);
    expect(counted).toEqual(['job job_failed']);
    expect(events()).toContainEqual(
      expect.objectContaining({ event: 'push.refused', statuses: [403] }),
    );
    expect(lines.join('\n')).not.toContain('googleapis');
  });
});
