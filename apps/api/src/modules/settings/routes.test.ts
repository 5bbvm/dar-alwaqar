// The center's settings through the real routes (T1.1), in workerd: what is refused, what is stored,
// the notice every admin gets, and that neither an old version nor an ended session can write.
// Synthetic data only.
import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { sha256Hex } from '../../platform/crypto/digest.ts';
import { sql } from '../../platform/db/sql.ts';
import type { Principal } from '../../platform/http/principal.ts';
import { createFixture } from '../../testing/accounts-fixture.workerd.ts';
import { seedSession, send } from '../../testing/harness.ts';
import { jobScope } from '../../testing/job-scope.ts';
import { SETTINGS_SUBJECT_ID } from '../audit/index.ts';
import { updateSettings } from './service.ts';

const fx = createFixture();
const PHONE = '+962000000000';
const LINK = 'https://example.com/group';

async function admin() {
  const { personId } = await fx.account({ roles: ['admin'] });
  const token = await seedSession(fx.db, { personId, role: 'admin' });
  return { personId, token };
}
const read = async (token: string) =>
  (await send(fx.app, '/api/admin/settings', { token })).json() as Promise<unknown>;
const save = (token: string, body: unknown) =>
  send(fx.app, '/api/admin/settings', { method: 'PUT', body, token });

const EntryRow = z.object({
  actor_id: z.string(),
  subject_type: z.string(),
  subject_id: z.string(),
  details: z.string(),
});
const entries = () =>
  fx.db.all(
    sql`SELECT actor_id, subject_type, subject_id, details FROM audit_log
        WHERE action = 'settings.updated' ORDER BY id`,
    EntryRow,
  );

beforeEach(async () => {
  await fx.db.run(sql`DELETE FROM center_settings`);
});

describe("the center's settings", () => {
  it('are empty at version 0 until they are first saved', async () => {
    const { token } = await admin();
    expect(await read(token)).toEqual({ contactPhone: null, groupLink: null, version: 0 });
  });

  it('are stored in one form, with one notice that names the fields and no value', async () => {
    const { personId, token } = await admin();
    const before = (await entries()).length;
    const response = await save(token, {
      contactPhone: '+962 (00) 000-0000',
      groupLink: 'HTTPS://Example.com/group',
      version: 0,
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const saved = { contactPhone: PHONE, groupLink: LINK, version: 1 };
    expect(await response.json()).toEqual(saved);
    expect(await read(token)).toEqual(saved);
    expect((await entries()).slice(before)).toEqual([
      {
        actor_id: personId,
        subject_type: 'settings',
        subject_id: SETTINGS_SUBJECT_ID,
        details: '{"fields":["contactPhone","groupLink"]}',
      },
    ]);

    const other = await admin();
    const page = z
      .object({ notices: z.array(z.looseObject({ action: z.string() })) })
      .parse(await (await send(fx.app, '/api/admin/notices', { token: other.token })).json());
    expect(page.notices.map((notice) => notice.action)).toContain('settings.updated');
  });

  it('record only what changed, and nothing when nothing did', async () => {
    const { token } = await admin();
    await save(token, { contactPhone: PHONE, groupLink: LINK, version: 0 });
    const before = (await entries()).length;
    const same = await save(token, { contactPhone: PHONE, groupLink: LINK, version: 1 });
    expect(await same.json()).toMatchObject({ version: 1 });
    expect(await entries()).toHaveLength(before);
    await save(token, { contactPhone: PHONE, groupLink: null, version: 1 });
    expect((await entries()).at(-1)?.details).toBe('{"fields":["groupLink"]}');
    expect(await read(token)).toEqual({ contactPhone: PHONE, groupLink: null, version: 2 });
  });

  it.each([
    ['a script link', { groupLink: 'javascript:alert(1)' }],
    ['a plain http link', { groupLink: 'http://example.com/group' }],
    ['a data link', { groupLink: 'data:text/html,x' }],
    ['a link with a name before the host', { groupLink: 'https://bank.example@example.com/x' }],
    ['a link to an address without a name', { groupLink: 'https://192.0.2.1/x' }],
    ['a link to a single word', { groupLink: 'https://localhost/x' }],
    ['a relative link', { groupLink: '/group' }],
    ['an empty link', { groupLink: '' }],
    ['a link over 200 characters', { groupLink: `https://example.com/${'a'.repeat(181)}` }],
    ['a link that grows over 200', { groupLink: `https://example.com/${'م'.repeat(60)}` }],
    ['a local phone', { contactPhone: '0600000000' }],
    ['a phone with the domestic zero', { contactPhone: '+962 (0)0 000 0000' }],
    ['a phone with letters', { contactPhone: '+96200000000x' }],
    ['a phone that is too short', { contactPhone: '+9620000' }],
    ['a phone that is too long', { contactPhone: '+9620000000000000' }],
    ['an unknown field', { note: 'x' }],
    ['a missing version', { version: undefined }],
  ])('refuse %s, and store nothing', async (_name, change) => {
    const { token } = await admin();
    const response = await save(token, {
      contactPhone: null,
      groupLink: null,
      version: 0,
      ...change,
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: 'validation_failed' });
    expect(await read(token)).toMatchObject({ version: 0 });
  });

  it('show a look-alike host as it really is', async () => {
    const { token } = await admin();
    const response = await save(token, {
      contactPhone: null,
      groupLink: 'https://ex\u0430mple.com/',
      version: 0,
    });
    expect(await response.json()).toMatchObject({
      groupLink: expect.stringMatching(/^https:\/\/xn--/),
    });
  });

  it('refuse an old version, and keep what the other admin saved', async () => {
    const [one, two] = [await admin(), await admin()];
    await save(one.token, { contactPhone: PHONE, groupLink: null, version: 0 });
    const late = await save(two.token, { contactPhone: null, groupLink: LINK, version: 0 });
    expect(late.status).toBe(409);
    expect(await late.json()).toMatchObject({ code: 'stale_version' });
    expect(await read(two.token)).toEqual({ contactPhone: PHONE, groupLink: null, version: 1 });
  });
});

describe('two saves at once', () => {
  it('let exactly one of them through, with one entry', async () => {
    const [one, two] = [await admin(), await admin()];
    const before = (await entries()).length;
    const responses = await Promise.all([
      save(one.token, { contactPhone: PHONE, groupLink: null, version: 0 }),
      save(two.token, { contactPhone: null, groupLink: LINK, version: 0 }),
    ]);
    expect(responses.map(({ status }) => status).toSorted()).toEqual([200, 409]);
    expect(await entries()).toHaveLength(before + 1);
    expect(await read(one.token)).toMatchObject({ version: 1 });
  });
});

describe('an admin revoked while saving', () => {
  const { scope } = jobScope();
  const update = { contactPhone: PHONE, groupLink: null, version: 0 };

  /** The service as the route calls it, after the guard read the session: the race's exact moment. */
  async function attempt(revoke: (personId: string) => Promise<unknown>) {
    const { personId, token } = await admin();
    const caller = { personId, sessionKey: await sha256Hex(token) } as Principal;
    await revoke(personId);
    return updateSettings(fx, scope, caller, update);
  }

  it.each([
    [
      'their session ended',
      (id: string) => fx.db.run(sql`DELETE FROM sessions WHERE person_id = ${id}`),
    ],
    [
      'their account was disabled',
      (id: string) =>
        fx.db.run(sql`UPDATE accounts SET status = 'disabled' WHERE person_id = ${id}`),
    ],
    [
      'their admin role was removed',
      (id: string) => fx.db.run(sql`DELETE FROM account_roles WHERE person_id = ${id}`),
    ],
  ])('writes nothing when %s', async (_name, revoke) => {
    const before = (await entries()).length;
    await expect(attempt(revoke)).rejects.toMatchObject({ status: 401, code: 'unauthenticated' });
    expect(await entries()).toHaveLength(before);
    const { token } = await admin();
    expect(await read(token)).toMatchObject({ version: 0 });
  });
});
