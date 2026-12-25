// The admin list through the real route (T0.7b), in workerd: the active admins with their names and
// the caller marked, nobody else, ID and name only, never cached, in a fixed number of statements
// with pinned query plans. The role checks are the access matrix's. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Database } from '../../platform/db/database.ts';
import { type SqlStatement, sql } from '../../platform/db/sql.ts';
import { createFixture } from '../../testing/accounts-fixture.workerd.ts';
import { recordingDatabase, seedSession, send } from '../../testing/harness.ts';
import { getPersonNames } from '../people/index.ts';
import { AdminListSchema } from './model.ts';
import { createAccountsRepository } from './repository.ts';

const fx = createFixture();

type Entry = z.infer<typeof AdminListSchema>['admins'][number];

async function listAs(personId: string): Promise<{ response: Response; admins: Entry[] }> {
  const token = await seedSession(fx.db, { personId, role: 'admin' });
  const response = await send(fx.app, '/api/admin/admins', { method: 'GET', token });
  const admins = response.status === 200 ? AdminListSchema.parse(await response.json()).admins : [];
  return { response, admins };
}

describe('GET /api/admin/admins', () => {
  it('lists the active admins by name, marks the caller, and leaves everyone else out', async () => {
    const caller = await fx.account({ roles: ['admin'], fullName: 'مدير تجريبي باء' });
    const peer = await fx.account({ roles: ['admin', 'teacher'], fullName: 'مدير تجريبي ألف' });
    const disabled = await fx.account({
      roles: ['admin'],
      fullName: 'مدير تجريبي معطل',
      status: 'disabled',
    });
    const teacher = await fx.account({ roles: ['teacher'], fullName: 'معلم تجريبي' });
    const erased = await fx.account({ roles: ['admin'], fullName: 'مدير تجريبي ممحو' });
    await fx.db.run(
      sql`UPDATE people SET status = 'anonymised', full_name = NULL, gender = NULL, erased_at = ${Date.now()}
          WHERE id = ${erased.personId}`,
    );

    const { response, admins } = await listAs(caller.personId);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');

    const ids = admins.map((admin) => admin.personId);
    expect(ids).toContain(caller.personId);
    expect(ids).toContain(peer.personId);
    for (const absent of [disabled, teacher, erased]) expect(ids).not.toContain(absent.personId);

    expect(admins.find((admin) => admin.personId === caller.personId)).toEqual({
      personId: caller.personId,
      fullName: 'مدير تجريبي باء',
      self: true,
    });
    expect(admins.find((admin) => admin.personId === peer.personId)).toEqual({
      personId: peer.personId,
      fullName: 'مدير تجريبي ألف',
      self: false,
    });
    expect(admins.filter((admin) => admin.self)).toHaveLength(1);
    // Alphabetical: ألف before باء.
    expect(ids.indexOf(peer.personId)).toBeLessThan(ids.indexOf(caller.personId));
  });

  it('answers ID, name and the caller mark only', async () => {
    const caller = await fx.account({ roles: ['admin'], fullName: 'مدير تجريبي جيم' });
    const token = await seedSession(fx.db, { personId: caller.personId, role: 'admin' });
    const body = (await (
      await send(fx.app, '/api/admin/admins', { method: 'GET', token })
    ).json()) as { admins: Record<string, unknown>[] };
    expect(Object.keys(body)).toEqual(['admins']);
    for (const admin of body.admins) {
      expect(Object.keys(admin).sort()).toEqual(['fullName', 'personId', 'self']);
    }
  });

  it('orders equal names by ID, so the order is stable', async () => {
    const one = await fx.account({ roles: ['admin'], fullName: 'مدير تجريبي مكرر' });
    const two = await fx.account({ roles: ['admin'], fullName: 'مدير تجريبي مكرر' });
    const { admins } = await listAs(one.personId);
    const twins = admins.filter((admin) => admin.fullName === 'مدير تجريبي مكرر');
    expect(twins.map((admin) => admin.personId)).toEqual(
      [one.personId, two.personId].sort((a, b) => (a < b ? -1 : 1)),
    );
  });

  it('reads in three statements and writes nothing', async () => {
    const recorder = recordingDatabase(fx.db);
    const recorded = createFixture(undefined, [], { appDb: recorder.db });
    const caller = await fx.account({ roles: ['admin'], fullName: 'مدير تجريبي دال' });
    const token = await seedSession(fx.db, { personId: caller.personId, role: 'admin' });
    recorder.reads.length = 0;
    recorder.writes.length = 0;
    const response = await send(recorded.app, '/api/admin/admins', { method: 'GET', token });
    expect(response.status).toBe(200);
    // The session (1), the admin IDs (1), the names (1).
    expect({ reads: recorder.reads.length, writes: recorder.writes.length }).toEqual({
      reads: 3,
      writes: 0,
    });
  });
});

describe('the query plans (T0.7b)', () => {
  const PlanRow = z.object({ detail: z.string() });
  const planOf = async (statement: SqlStatement): Promise<string> =>
    (await fx.db.all(sql`EXPLAIN QUERY PLAN ${statement}`, PlanRow))
      .map((row) => row.detail)
      .join(' | ');

  const capturing = (issued: SqlStatement[]): Database => ({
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
  });

  it('joins each admin role to its account by primary key', async () => {
    const issued: SqlStatement[] = [];
    await createAccountsRepository(capturing(issued)).activeAdminIds();
    expect(issued).toHaveLength(1);
    const plan = await planOf(issued[0] as SqlStatement);
    // account_roles has no index on the role: it is walked through its primary key (a few hundred
    // rows at one centre), and each account is then found by its primary key.
    expect(plan).toMatch(/SEARCH a USING INDEX sqlite_autoindex_accounts_1 \(person_id=\?\)/);
    expect(plan).toMatch(/SCAN r(?: USING COVERING INDEX sqlite_autoindex_account_roles_1)?\b/);
  });

  it('reads the names by primary key, never the whole people table', async () => {
    const issued: SqlStatement[] = [];
    const person = await fx.account({ roles: ['admin'], fullName: 'مدير تجريبي هاء' });
    expect(await getPersonNames({ db: capturing(issued) }, [person.personId])).toEqual([
      { id: person.personId, fullName: 'مدير تجريبي هاء' },
    ]);
    expect(issued).toHaveLength(1);
    const plan = await planOf(issued[0] as SqlStatement);
    expect(plan).toMatch(/SEARCH people USING INDEX sqlite_autoindex_people_1 \(id=\?\)/);
    expect(plan).not.toMatch(/SCAN people\b/);
  });

  it('reads nothing for an empty list', async () => {
    const issued: SqlStatement[] = [];
    expect(await getPersonNames({ db: capturing(issued) }, [])).toEqual([]);
    expect(issued).toHaveLength(0);
  });
});
