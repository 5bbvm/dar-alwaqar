// The admins' lists and the person page through the real routes (T1.3a), in workerd: who is on each list, the
// search in every spelling, the pages, what an erased or disabled person looks like, and the number of
// reads. Synthetic data only.
import type { Role } from '@dar-alwaqar/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { randomId } from '../../platform/crypto/tokens.ts';
import { sql } from '../../platform/db/sql.ts';
import { createFixture, sharedDb, TEST_ACCOUNTS } from '../../testing/accounts-fixture.workerd.ts';
import { recordingDatabase, seedSession, send } from '../../testing/harness.ts';
import {
  type ListPeopleRequest,
  PeopleListSchema,
  PersonPageSchema,
  SameNameSchema,
} from './model.ts';

const fx = createFixture();
let token = '';
let adminId = '';

beforeAll(async () => {
  adminId = (await fx.account({ roles: ['admin'], fullName: 'Synthetic Admin' })).personId;
  token = await seedSession(fx.db, { personId: adminId, role: 'admin' });
});

const post = (path: string, body: unknown, app = fx.app) =>
  send(app, `/api/admin/people/${path}`, { method: 'POST', body, token });
const parse = async <T>(schema: z.ZodType<T>, response: Response): Promise<T> => {
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  return schema.parse(await response.json());
};
const list = async (request: Partial<ListPeopleRequest>, app = fx.app) =>
  parse(
    PeopleListSchema,
    await post(
      'search',
      { list: 'students', search: '', awaitingFirstSignIn: false, offset: 0, ...request },
      app,
    ),
  );

async function student(fullName: string): Promise<string> {
  const id = randomId();
  await fx.db.commit([
    sql`INSERT INTO people (id, full_name, gender, status, created_at, updated_at)
        VALUES (${id}, ${fullName}, 'male', 'active', 1, 1)`,
    sql`INSERT INTO students (person_id, created_at) VALUES (${id}, 1)`,
  ]);
  return id;
}
const erase = (id: string) =>
  fx.db.run(
    sql`UPDATE people SET status = 'anonymised', full_name = NULL, gender = NULL, erased_at = 1
        WHERE id = ${id}`,
  );
const linked = (studentId: string, guardianId: string, at = 1) =>
  fx.db.run(
    sql`INSERT INTO guardianships (student_id, guardian_id, created_at)
        VALUES (${studentId}, ${guardianId}, ${at})`,
  );
/** The fixture's key is called 'synthetic'. */
const phone = (personId: string, keyId = 'synthetic') =>
  fx.db.run(
    sql`INSERT INTO push_subscriptions (id, person_id, endpoint, vapid_key_id, registered_at)
        VALUES (${randomId()}, ${personId}, ${`https://fcm.googleapis.com/fcm/send/${randomId()}`}, ${keyId}, 1)`,
  );
/** A word no other test uses, so each test sees only its own people. */
const word = () => `w${randomId()}`;

describe('the lists', () => {
  it('hold the people of that kind only, disabled ones included and erased ones not', async () => {
    const mark = word();
    const account = (name: string, roles: readonly Role[], status?: 'disabled') =>
      fx.account({
        fullName: `${mark} ${name}`,
        roles: [...roles],
        ...(status === undefined ? {} : { status }),
      });
    const child = await student(`${mark} child`);
    await erase(await student(`${mark} erased`));
    const both = await account('both', ['parent', 'teacher']);
    const off = await account('off', ['parent'], 'disabled');
    const gone = await account('gone', ['parent']);
    await erase(gone.personId);

    expect(await list({ search: mark })).toEqual({
      total: 1,
      awaitingFirstSignIn: 0,
      withoutPush: 0,
      people: [
        { personId: child, fullName: `${mark} child`, children: [], section: null, account: null },
      ],
    });
    const active = { status: 'active', awaitingFirstSignIn: false, withoutPush: true };
    expect((await list({ list: 'parents', search: mark })).people).toEqual([
      {
        personId: both.personId,
        fullName: `${mark} both`,
        children: [],
        section: null,
        account: active,
      },
      {
        personId: off.personId,
        fullName: `${mark} off`,
        children: [],
        section: null,
        account: { status: 'disabled', awaitingFirstSignIn: false, withoutPush: false },
      },
    ]);
    expect((await list({ list: 'teachers', search: mark })).people).toHaveLength(1);
    const admins = await list({ list: 'admins' });
    expect(admins.people.map(({ personId }) => personId)).toContain(adminId);
  });

  it('narrow to the accounts awaiting a first sign-in, and count them whatever the search', async () => {
    const mark = word();
    const waiting = await fx.account({
      fullName: `${mark} new`,
      roles: ['teacher'],
      mustChangePassword: true,
    });
    await fx.account({ fullName: `${mark} old`, roles: ['teacher'] });
    await fx.account({
      fullName: `${mark} off`,
      roles: ['teacher'],
      mustChangePassword: true,
      status: 'disabled',
    });
    const narrowed = await list({ list: 'teachers', search: mark, awaitingFirstSignIn: true });
    expect(narrowed.people.map(({ personId }) => personId)).toEqual([waiting.personId]);
    expect(narrowed.total).toBe(1);
    const nobody = await list({ list: 'teachers', search: word() });
    expect(nobody).toEqual({ total: 0, awaitingFirstSignIn: 1, withoutPush: 0, people: [] });
    expect((await list({ awaitingFirstSignIn: true })).total).toBe(0);
  });

  it.each([
    ['another alef', '\u0623\u062D\u0645\u062F', '\u0627\u062D\u0645\u062F'],
    ['diacritics', '\u0632\u064A\u062F', '\u0632\u064E\u064A\u0652\u062F'],
    ['ta marbuta as ha', '\u0633\u0627\u0631\u0629', '\u0633\u0627\u0631\u0647'],
    [
      'a pasted direction mark and spaces',
      '\u0639\u0645\u0631',
      '\u200F \u0639\u0645\u0631\u200E ',
    ],
    ['a line break between two words', 'Synthetic Pasted', 'Synthetic\r\n\tPasted'],
    ['a part of the name', '\u0639\u0628\u062F \u0627\u0644\u0644\u0647', '\u0627\u0644\u0644'],
  ])('find a name typed with %s', async (_label, stored, typed) => {
    const id = await student(stored);
    const found = await list({ search: typed });
    expect(found.people.map(({ personId }) => personId)).toContain(id);
  });

  it('find the parents in ordinary use that no notification reaches', async () => {
    const mark = word();
    const count = async () => (await list({ list: 'parents' })).withoutPush;
    const before = await count();
    const parent = (name: string, options: object = {}) =>
      fx.account({ fullName: `${mark} ${name}`, roles: ['parent'], ...options });
    const [on, off, old] = [await parent('on'), await parent('off'), await parent('old')];
    const both = await parent('both', { roles: ['parent', 'teacher'] });
    const waiting = await parent('waiting', { mustChangePassword: true });
    const disabled = await parent('disabled', { status: 'disabled' });
    await phone(on.personId);
    await phone(on.personId);
    // Made with an earlier key: nothing reaches it until its app is opened again.
    await phone(old.personId, 'earlier');

    const all = await list({ list: 'parents', search: mark });
    expect(
      all.people
        .filter(({ account }) => account?.withoutPush)
        .map(({ personId }) => personId)
        .sort(),
    ).toEqual([both, off, old].map(({ personId }) => personId).sort());
    expect(all.total).toBe(6);
    const narrowed = await list({ list: 'parents', search: mark, withoutPush: true });
    expect(narrowed.people.map(({ fullName }) => fullName)).toEqual([
      `${mark} both`,
      `${mark} off`,
      `${mark} old`,
    ]);
    expect(narrowed).toMatchObject({ total: 3, withoutPush: before + 3 });
    // The count is of the whole list, and only parents have it.
    expect(await count()).toBe(before + 3);
    const teachers = await list({ list: 'teachers', search: mark, withoutPush: true });
    expect(teachers).toMatchObject({
      total: 1,
      withoutPush: 0,
      people: [{ account: { withoutPush: false } }],
    });

    const push = async (id: string) =>
      (await parse(PersonPageSchema, await send(fx.app, `/api/admin/people/${id}`, { token })))
        .account?.push;
    expect(await push(on.personId)).toBe(true);
    expect(await push(old.personId)).toBe(false);
    expect(await push(both.personId)).toBe(false);
    expect(await push(waiting.personId)).toBeNull();
    expect(await push(disabled.personId)).toBeNull();
    expect(await push(adminId)).toBeNull();
  });

  it('take a wildcard as plain text', async () => {
    const mark = word();
    await student(`${mark} plain`);
    const odd = await student(`${mark} 100%_`);
    for (const search of ['%', '_', '0%_']) {
      const { people } = await list({ search });
      expect(people.map(({ personId }) => personId)).toEqual([odd]);
    }
  });

  it('come in pages of 50 sorted by name, each with the total, also past the end', async () => {
    const mark = word();
    const ids = Array.from({ length: 53 }, () => randomId());
    await fx.db.commit(
      ids.flatMap((id, index) => [
        sql`INSERT INTO people (id, full_name, gender, status, created_at, updated_at)
            VALUES (${id}, ${`${mark} ${String(99 - index)}`}, 'male', 'active', 1, 1)`,
        sql`INSERT INTO students (person_id, created_at) VALUES (${id}, 1)`,
      ]),
    );
    const first = await list({ search: mark });
    const second = await list({ search: mark, offset: 50 });
    expect([first.total, first.people.length]).toEqual([53, 50]);
    expect([second.total, second.people.length]).toEqual([53, 3]);
    expect([...first.people, ...second.people].map(({ personId }) => personId)).toEqual(
      ids.toReversed(),
    );
    expect(await list({ search: mark, offset: 100 })).toMatchObject({ total: 53, people: [] });
  });

  it('name each parent’s children, and find the students without a parent', async () => {
    const mark = word();
    const [one, two] = [
      await fx.account({ roles: ['parent'], fullName: `${mark} p1` }),
      await fx.account({ roles: ['parent'], fullName: `${mark} p2` }),
    ];
    const [first, second, alone] = [
      await student(`${mark} c1`),
      await student(`${mark} c2`),
      await student(`${mark} c3`),
    ];
    await linked(second, one.personId, 1);
    await linked(first, one.personId, 2);
    const parents = await list({ list: 'parents', search: mark });
    expect(parents.people.map(({ personId, children }) => [personId, children])).toEqual([
      [one.personId, [`${mark} c2`, `${mark} c1`]],
      [two.personId, []],
    ]);
    const without = await list({ search: mark, withoutGuardian: true });
    expect(without).toMatchObject({ total: 1, people: [{ personId: alone, children: [] }] });
    expect((await list({ search: mark })).total).toBe(3);
    const { people } = await parse(
      SameNameSchema,
      await post('same-name', { fullName: `${mark} p1` }),
    );
    expect(people).toMatchObject([{ children: [`${mark} c2`, `${mark} c1`] }]);
  });

  it('take at most five reads after the session, whatever the size', async () => {
    const recorder = recordingDatabase(sharedDb);
    const { app } = createFixture(TEST_ACCOUNTS, [], { appDb: recorder.db });
    // The parents' list also reads the links, the children's names (T1.3b), and who has push (T3.4).
    const parent = await fx.account({ roles: ['parent'] });
    await linked(await student('Synthetic Child'), parent.personId);
    for (const [name, count] of [
      ['students', 4],
      ['teachers', 2],
      ['parents', 5],
    ] as const) {
      recorder.reads.length = 0;
      await list({ list: name }, app);
      const reads = recorder.reads.filter((text) => !/FROM\s+sessions/.test(text));
      expect(reads, name).toHaveLength(count);
    }
    expect(recorder.writes).toEqual([]);
  });

  it.each([
    ['an unknown list', { list: 'everyone' }],
    ['a negative offset', { offset: -1 }],
    ['a long search', { search: 'x'.repeat(201) }],
  ])('refuse %s', async (_label, change) => {
    const body = { list: 'students', search: '', awaitingFirstSignIn: false, offset: 0, ...change };
    expect((await post('search', body)).status).toBe(400);
  });

  it('never write the searched name to a log line', async () => {
    const mark = word();
    await list({ search: mark });
    expect(fx.lines.join('\n')).not.toContain(mark);
  });
});

describe('the same-name warning', () => {
  it('names who has the name in another spelling, what they are, and nobody else', async () => {
    const mark = word();
    const child = await student(`${mark} \u0623\u062D\u0645\u062F`);
    const parent = await fx.account({
      fullName: `${mark} \u0627\u062D\u0645\u062F`,
      roles: ['parent', 'teacher'],
    });
    await student(`${mark} \u0623\u062D\u0645\u062F \u0632\u064A\u062F`);
    const { people } = await parse(
      SameNameSchema,
      await post('same-name', { fullName: ` ${mark}  \u0622\u062D\u0645\u062F` }),
    );
    expect(people).toHaveLength(2);
    expect(people).toContainEqual(
      expect.objectContaining({ personId: child, student: true, roles: [] }),
    );
    expect(people).toContainEqual(
      expect.objectContaining({
        personId: parent.personId,
        student: false,
        roles: ['parent', 'teacher'],
      }),
    );
    const none = await post('same-name', { fullName: ' \u200F ' });
    expect(await parse(SameNameSchema, none)).toEqual({ people: [] });
  });
});

describe('the person page', () => {
  const page = async (id: string) =>
    parse(PersonPageSchema, await send(fx.app, `/api/admin/people/${id}`, { token }));

  it('shows a parent with the login code, and a student without an account', async () => {
    const parent = await fx.account({ roles: ['parent'], gender: 'female' });
    expect(await page(parent.personId)).toEqual({
      personId: parent.personId,
      fullName: parent.fullName,
      gender: 'female',
      version: 1,
      student: false,
      guardians: [],
      children: [],
      enrollments: [],
      account: {
        loginCode: parent.loginCode,
        status: 'active',
        awaitingFirstSignIn: false,
        push: false,
        roles: ['parent'],
      },
    });
    const child = await student('Synthetic Child');
    expect(await page(child)).toMatchObject({ student: true, account: null });
  });

  it('shows a student’s parents and a parent’s children, not a sibling’s other parent', async () => {
    const [one, two] = [
      await fx.account({ roles: ['parent'] }),
      await fx.account({ roles: ['parent'] }),
    ];
    const [child, sibling] = [await student('Synthetic One'), await student('Synthetic Two')];
    await linked(child, one.personId, 1);
    await linked(sibling, one.personId, 2);
    await linked(sibling, two.personId, 3);
    expect(await page(child)).toMatchObject({
      guardians: [{ personId: one.personId, fullName: one.fullName }],
      children: [],
      enrollments: [],
    });
    expect(await page(one.personId)).toMatchObject({
      guardians: [],
      children: [
        { personId: child, fullName: 'Synthetic One' },
        { personId: sibling, fullName: 'Synthetic Two' },
      ],
    });
  });

  it('shows a disabled account as disabled, and not as awaiting a first sign-in', async () => {
    const off = await fx.account({
      roles: ['teacher'],
      mustChangePassword: true,
      status: 'disabled',
    });
    expect((await page(off.personId)).account).toMatchObject({
      status: 'disabled',
      awaitingFirstSignIn: false,
      loginCode: off.loginCode,
    });
  });

  it("never shows an admin's login code", async () => {
    const admin = await fx.account({ roles: ['admin', 'parent'] });
    expect((await page(admin.personId)).account).toMatchObject({ loginCode: null });
  });
});
