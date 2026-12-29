// The security notices through the real routes (T0.5b, design §3.8, plan B5), in workerd: every admin
// sees the notice actions after their own mark, oldest first, 50 at a time; "seen" moves only their
// mark, never backwards and never past a notice that could not yet have been served; activation sets
// the mark. The read writes nothing. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { randomId } from '../../platform/crypto/tokens.ts';
import type { Database } from '../../platform/db/database.ts';
import { type SqlStatement, sql } from '../../platform/db/sql.ts';
import { createFixture } from '../../testing/accounts-fixture.workerd.ts';
import { recordingDatabase, seedSession, send } from '../../testing/harness.ts';
import {
  bootstrappedAdmin,
  enrolledAdmin,
  enrolTotp,
  openStep,
  totpCode,
} from '../../testing/mfa-fixture.workerd.ts';
import { NOTICE_ACTIONS, NOTICE_PAGE_SIZE } from './model/actions.ts';
import { createNoticeRepository } from './repository.ts';

const fx = createFixture();

interface Viewer {
  readonly personId: string;
  readonly token: string;
}

const MaxRow = z.object({ id: z.number().nullable() });
const newest = async (): Promise<number> =>
  (await fx.db.first(sql`SELECT MAX(id) AS id FROM audit_log`, MaxRow))?.id ?? 0;

const MarkRow = z.object({ seen: z.number() });
const markOf = async (personId: string): Promise<number | null> =>
  (
    await fx.db.first(
      sql`SELECT seen_audit_id AS seen FROM audit_notice_marks WHERE person_id = ${personId}`,
      MarkRow,
    )
  )?.seen ?? null;

/** An admin with a session and a mark at the newest entry, so it starts with nothing unseen. */
async function viewer(options: { mark?: boolean } = {}): Promise<Viewer> {
  const account = await fx.account({ roles: ['admin'] });
  const token = await seedSession(fx.db, { personId: account.personId, role: 'admin' });
  if (options.mark !== false) {
    await fx.db.run(
      sql`INSERT INTO audit_notice_marks (person_id, seen_audit_id, updated_at)
          VALUES (${account.personId}, ${await newest()}, ${Date.now()})`,
    );
  }
  return { personId: account.personId, token };
}

/** Writes one audit entry directly and returns its ID. */
async function entry(action: string, details = '{}'): Promise<number> {
  const subject = randomId();
  await fx.db.run(
    sql`INSERT INTO audit_log (occurred_at, actor_id, action, subject_type, subject_id, request_id, details)
        VALUES (${Date.now()}, NULL, ${action}, 'person', ${subject}, ${randomId()}, ${details})`,
  );
  return newest();
}

interface Page {
  notices: {
    id: number;
    action: string;
    subjectId: string;
    actorId: string | null;
    details: unknown;
  }[];
  more: boolean;
}

async function read(who: Viewer): Promise<Page> {
  const response = await send(fx.app, '/api/admin/notices', { method: 'GET', token: who.token });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  return (await response.json()) as Page;
}

const seen = (who: Viewer, upToId: unknown) =>
  send(fx.app, '/api/admin/notices/seen', { body: { upToId }, token: who.token });

describe('the security notices', () => {
  it('lists the notice actions, and nothing else', () => {
    expect([...NOTICE_ACTIONS].sort()).toEqual([
      'account.failure_pattern',
      'admin.added',
      'admin.disabled',
      'admin.enabled',
      'admin.reissued',
      'admin.removed',
      'admin.renamed',
      'admin.roles_changed',
      'backup.downloaded',
      'mfa.break_glass',
      'mfa.cleared_after_restore',
      'mfa.enrolled',
      'mfa.failure_pattern',
      'mfa.login_totp',
      'mfa.recovery_used',
      'mfa.reset_by_peer',
      'service.alert',
      'service.errors',
      'settings.updated',
    ]);
  });

  it('shows the notices after the mark, oldest first, typed, and only notice actions', async () => {
    const who = await viewer();
    const first = await entry('mfa.login_totp');
    await entry('account.created', '{"roles":["teacher"],"mustChangePassword":true}');
    const second = await entry('mfa.recovery_used', '{"kind":"recovery","remaining":9}');
    const page = await read(who);
    expect(page.more).toBe(false);
    expect(page.notices.map((notice) => [notice.id, notice.action])).toEqual([
      [first, 'mfa.login_totp'],
      [second, 'mfa.recovery_used'],
    ]);
    expect(page.notices[1]).toMatchObject({
      actorId: null,
      details: { kind: 'recovery', remaining: 9 },
    });
  });

  it('serves a stored notice whose details no longer parse, with its IDs and no details', async () => {
    const who = await viewer();
    const broken = await entry('mfa.recovery_used', '{"unexpected":true}');
    const garbled = await entry('mfa.login_totp', '[1]');
    const fine = await entry('mfa.login_totp');
    const page = await read(who);
    expect(page.notices.map((notice) => [notice.id, notice.details])).toEqual([
      [broken, null],
      [garbled, null],
      [fine, {}],
    ]);
    expect(page.notices[0]).toMatchObject({ action: 'mfa.recovery_used', actorId: null });
  });

  it('never marks a notice seen before it could be served: 120 unseen, 50 at a time (B5)', async () => {
    const who = await viewer();
    const ids: number[] = [];
    for (let index = 0; index < 120; index += 1) ids.push(await entry('mfa.login_totp'));
    const served: number[] = [];
    for (;;) {
      const page = await read(who);
      expect(page.notices.length).toBeLessThanOrEqual(50);
      served.push(...page.notices.map((notice) => notice.id));
      // The client claims far more than it was shown; the mark stops at the last one served.
      const response = await seen(who, Number.MAX_SAFE_INTEGER);
      expect(response.status).toBe(200);
      const { seenUpTo } = (await response.json()) as { seenUpTo: number };
      expect(seenUpTo).toBe(page.notices.at(-1)?.id ?? seenUpTo);
      if (!page.more) break;
    }
    expect(served).toEqual(ids);
    expect(await markOf(who.personId)).toBe(ids.at(-1));
  });

  it('never moves the mark back, and writes nothing when nothing is unseen', async () => {
    const who = await viewer();
    const one = await entry('mfa.login_totp');
    const two = await entry('mfa.login_totp');
    expect(await (await seen(who, two)).json()).toEqual({ seenUpTo: two });
    expect(await (await seen(who, one)).json()).toEqual({ seenUpTo: two });
    expect(await markOf(who.personId)).toBe(two);
    // Nothing unseen: the mark stays where it is.
    expect(await (await seen(who, Number.MAX_SAFE_INTEGER)).json()).toEqual({ seenUpTo: two });
  });

  it('stops at an ID between notices that is not a notice itself', async () => {
    const who = await viewer();
    await entry('mfa.login_totp');
    const between = await entry('account.password_changed', '{"wasForced":false}');
    const after = await entry('mfa.login_totp');
    expect(await (await seen(who, between)).json()).toEqual({ seenUpTo: between });
    expect((await read(who)).notices.map((notice) => notice.id)).toEqual([after]);
  });

  it('shows everything to an admin with no mark yet, and creates none for "seen" at 0', async () => {
    const who = await viewer({ mark: false });
    await entry('mfa.login_totp');
    const page = await read(who);
    expect(page.notices.length).toBeGreaterThan(0);
    expect(page.notices[0]?.id).toBeLessThanOrEqual(page.notices.at(-1)?.id ?? 0);
    expect(await (await seen(who, 0)).json()).toEqual({ seenUpTo: 0 });
    expect(await markOf(who.personId)).toBeNull();
  });

  it("moves only the caller's own mark", async () => {
    const [one, two] = [await viewer(), await viewer()];
    const before = await markOf(two.personId);
    const id = await entry('mfa.login_totp');
    await seen(one, id);
    expect(await markOf(one.personId)).toBe(id);
    expect(await markOf(two.personId)).toBe(before);
  });

  it.each([[-1], [1.5], [Number.MAX_SAFE_INTEGER + 2], ['5'], [null]])(
    'refuses an upToId of %j',
    async (upToId) => {
      const who = await viewer();
      expect((await seen(who, upToId)).status).toBe(400);
    },
  );
});

describe('the mark at activation (design §3.8)', () => {
  it('starts at the newest entry, so a new admin sees only their own enrolment', async () => {
    await entry('mfa.login_totp');
    const admin = await enrolledAdmin(fx);
    // Past the bootstrap's forced password change, which would refuse every other route.
    await fx.db.run(
      sql`UPDATE accounts SET must_change_password = 0 WHERE person_id = ${admin.account.personId}`,
    );
    const page = await read({ personId: admin.account.personId, token: admin.token });
    expect(page.notices).toEqual([
      expect.objectContaining({
        action: 'mfa.enrolled',
        actorId: admin.account.personId,
        subjectId: admin.account.personId,
        details: { passkeys: 1, totp: true },
      }),
    ]);
  });

  it('is not created by a factor that does not activate', async () => {
    const account = await bootstrappedAdmin(fx);
    await enrolTotp(fx, await openStep(fx, account));
    expect(await markOf(account.personId)).toBeNull();
  });

  it('shows another admin a TOTP login, and nothing for a passkey login', async () => {
    const who = await viewer();
    const admin = await enrolledAdmin(fx);
    await fx.db.run(
      sql`UPDATE audit_notice_marks SET seen_audit_id = ${await newest()} WHERE person_id = ${who.personId}`,
    );
    const pendingToken = await openStep(fx, admin.account);
    const login = await send(fx.app, '/api/auth/mfa/totp', {
      body: { code: await totpCode(admin.secret, 1) },
      pendingToken,
    });
    expect(login.status).toBe(200);
    expect((await read(who)).notices).toEqual([
      expect.objectContaining({ action: 'mfa.login_totp', subjectId: admin.account.personId }),
    ]);
  });
});

describe('the query plan and statement budgets (design §6)', () => {
  const PlanRow = z.object({ detail: z.string() });

  // The statements exactly as the repository issues them, captured with their parameters. SQLite reads
  // each action's range of the index and then sorts the unseen notices by ID (a temporary B-tree):
  // the sort covers the caller's unseen notices only, which at this scale stay small (D-096). A
  // per-action UNION would avoid it but D1 caps a compound SELECT at 5 terms.
  it('reads the notices and the clamp through the (action, id) index, never the whole log', async () => {
    const issued: SqlStatement[] = [];
    const capturing: Database = {
      all: (statement, row) => {
        issued.push(statement);
        return fx.db.all(statement, row);
      },
      first: (statement, row) => {
        issued.push(statement);
        return fx.db.first(statement, row);
      },
      run: (statement) => fx.db.run(statement),
      snapshot: (statements) => fx.db.snapshot(statements),
      commit: (statements) => fx.db.commit(statements),
    };
    const notices = createNoticeRepository(capturing, NOTICE_ACTIONS);
    await notices.after(0, NOTICE_PAGE_SIZE + 1);
    await notices.clampedTarget(0, Number.MAX_SAFE_INTEGER, NOTICE_PAGE_SIZE);
    expect(issued).toHaveLength(2);
    for (const statement of issued) {
      const plan = (await fx.db.all(sql`EXPLAIN QUERY PLAN ${statement}`, PlanRow))
        .map((row) => row.detail)
        .join(' | ');
      expect(plan).toMatch(
        /SEARCH audit_log USING (?:COVERING )?INDEX audit_log_action_id \(action=\? AND id>\?\)/,
      );
      expect(plan).not.toMatch(/SCAN audit_log\b/);
    }
  });

  it('reads the notices and marks them seen in a fixed number of statements', async () => {
    const recorder = recordingDatabase(fx.db);
    const recorded = createFixture(undefined, [], { appDb: recorder.db });
    const who = await viewer();
    const id = await entry('mfa.login_totp');
    recorder.reads.length = 0;
    recorder.writes.length = 0;
    expect(
      (await send(recorded.app, '/api/admin/notices', { method: 'GET', token: who.token })).status,
    ).toBe(200);
    // The session (1), the mark (1), the page (1); no write.
    expect({ reads: recorder.reads.length, writes: recorder.writes.length }).toEqual({
      reads: 3,
      writes: 0,
    });
    recorder.reads.length = 0;
    const response = await send(recorded.app, '/api/admin/notices/seen', {
      body: { upToId: id },
      token: who.token,
    });
    expect(response.status).toBe(200);
    // The session (1), the mark (1), the clamp (1), the mark again (1); one upsert.
    expect({ reads: recorder.reads.length, writes: recorder.writes.length }).toEqual({
      reads: 4,
      writes: 1,
    });
  });
});
