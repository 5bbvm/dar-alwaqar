// Creating a student through the real route (T1.3a), in workerd: what is stored, what is refused, and that
// neither a repeated request nor an ended session writes anything. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { randomId } from '../../platform/crypto/tokens.ts';
import type { Database } from '../../platform/db/database.ts';
import { sql } from '../../platform/db/sql.ts';
import { createFixture, sharedDb, TEST_ACCOUNTS } from '../../testing/accounts-fixture.workerd.ts';
import { seedSession, send } from '../../testing/harness.ts';

const fx = createFixture();

async function admin() {
  const { personId } = await fx.account({ roles: ['admin'] });
  return { personId, token: await seedSession(fx.db, { personId, role: 'admin' }) };
}
const create = (token: string, body: unknown, app = fx.app) =>
  send(app, '/api/admin/students', { method: 'POST', body, token });
const child = (change: Record<string, unknown> = {}) => ({
  personId: randomId(),
  fullName: 'Synthetic Student',
  gender: 'female',
  ...change,
});

/** An app that lets `before` happen right before its batch: the other request that got there first. */
const racingApp = (before: () => Promise<unknown>) => {
  const appDb: Database = {
    ...sharedDb,
    commit: async (statements) => {
      await before();
      return sharedDb.commit(statements);
    },
  };
  return createFixture(TEST_ACCOUNTS, [], { appDb }).app;
};

const stored = (personId: string) =>
  fx.db.first(
    sql`SELECT p.full_name AS fullName, p.gender AS gender,
               (SELECT count(*) FROM students WHERE person_id = p.id) AS students,
               (SELECT count(*) FROM accounts WHERE person_id = p.id) AS accounts
        FROM people p WHERE p.id = ${personId}`,
    z.object({
      fullName: z.string(),
      gender: z.string(),
      students: z.number(),
      accounts: z.number(),
    }),
  );
const entriesOf = (personId: string) =>
  fx.db.all(
    sql`SELECT action, actor_id AS actorId, details FROM audit_log WHERE subject_id = ${personId}`,
    z.object({ action: z.string(), actorId: z.string().nullable(), details: z.string() }),
  );

describe('creating a student', () => {
  it('stores the person and the student, without an account, and records it without the name', async () => {
    const who = await admin();
    const request = child({ fullName: ' Synthetic  Student ' });
    const response = await create(who.token, request);
    expect(response.status).toBe(201);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({
      personId: request.personId,
      fullName: 'Synthetic Student',
    });
    expect(await stored(request.personId)).toEqual({
      fullName: 'Synthetic Student',
      gender: 'female',
      students: 1,
      accounts: 0,
    });
    expect(await entriesOf(request.personId)).toEqual([
      { action: 'student.created', actorId: who.personId, details: '{}' },
    ]);
  });

  it('refuses a repeated request, also with another name, and an ID that belongs to anyone', async () => {
    const who = await admin();
    const request = child();
    await create(who.token, request);
    for (const personId of [request.personId, who.personId]) {
      const again = await create(who.token, child({ personId, fullName: 'Synthetic Other' }));
      expect(again.status).toBe(409);
      expect(await again.json()).toMatchObject({ code: 'already_exists' });
    }
    expect(await stored(request.personId)).toMatchObject({ fullName: 'Synthetic Student' });
    expect(await entriesOf(request.personId)).toHaveLength(1);
  });

  it('creates one child when the same request arrives twice at once', async () => {
    const who = await admin();
    const request = child();
    const app = racingApp(() => create(who.token, request));
    const late = await create(who.token, request, app);
    expect(late.status).toBe(409);
    expect(await entriesOf(request.personId)).toHaveLength(1);
  });

  it('creates nobody when the caller is signed out in the meantime', async () => {
    const who = await admin();
    const request = child();
    const app = racingApp(() =>
      sharedDb.run(sql`DELETE FROM sessions WHERE person_id = ${who.personId}`),
    );
    expect((await create(who.token, request, app)).status).toBe(401);
    expect(await stored(request.personId)).toBeNull();
    expect(await entriesOf(request.personId)).toEqual([]);
  });

  it.each([
    ['a hidden direction mark in the name', { fullName: 'Synthetic\u202eStudent' }, 422],
    ['an empty name', { fullName: '  ' }, 422],
    ['no gender', { gender: undefined }, 400],
    ['an ID that is not random', { personId: 'child-1' }, 400],
    ['a field that is not offered yet', { sectionId: randomId() }, 400],
  ])('refuses %s', async (_label, change, status) => {
    const who = await admin();
    const request = child(change);
    expect((await create(who.token, request)).status).toBe(status);
    expect(await stored(request.personId)).toBeNull();
  });
});
