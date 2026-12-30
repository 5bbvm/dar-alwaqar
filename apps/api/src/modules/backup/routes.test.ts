// The backup endpoints through the app (T0.8c, D-108), in workerd with the real bucket. Roles are in the
// access matrix; here: the newest backup, the bytes, the audit entry before them, and the refusals.
import { env } from 'cloudflare:workers';
import { startTrace } from '@dar-alwaqar/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { sha256Hex } from '../../platform/crypto/digest.ts';
import { randomId } from '../../platform/crypto/tokens.ts';
import type { Database } from '../../platform/db/database.ts';
import { sql } from '../../platform/db/sql.ts';
import { createLogger } from '../../platform/observability/logger.ts';
import { requireObjectReader } from '../../platform/storage/binding.ts';
import { createFixture, type Fixture } from '../../testing/accounts-fixture.workerd.ts';
import { seedSession, send } from '../../testing/harness.ts';
import { COMPONENT_IDS } from '../audit/index.ts';
import { createFreshnessJob, STALE_AFTER_MS } from './service/latest.ts';

const fx = createFixture();
const HASH = 'ab'.repeat(32);
const OLD = 'exports/v1/2026-01-01T00-00-00Z-ffffffff.age';
const NEW = 'exports/v1/2026-01-02T00-00-00Z-00000000.age';

const put = (key: string, body = 'cipher', customMetadata: Record<string, string> = {}) =>
  env.BACKUPS.put(key, body, { customMetadata: { sha256: HASH, ...customMetadata } });

beforeEach(async () => {
  const { objects } = await env.BACKUPS.list();
  for (const { key } of objects) await env.BACKUPS.delete(key);
});

async function adminOf(reauthAt = Date.now()): Promise<{ personId: string; token: string }> {
  const { personId } = await fx.account({ roles: ['admin'] });
  const token = await seedSession(fx.db, { personId, role: 'admin', reauthAt });
  return { personId, token };
}
const download = (token: string, key: string, on: Fixture = fx) =>
  send(on.app, '/api/admin/backups/download', { body: { key }, token });

const EntryRow = z.object({ subject_id: z.string(), details: z.string() });
const entriesOf = (personId: string) =>
  fx.db.all(
    sql`SELECT subject_id, details FROM audit_log
        WHERE action = 'backup.downloaded' AND actor_id = ${personId}`,
    EntryRow,
  );

describe('GET /api/admin/backups/latest', () => {
  it('answers the newest backup, ignoring names the export never writes', async () => {
    const { token } = await adminOf();
    const read = async (): Promise<unknown> =>
      (await send(fx.app, '/api/admin/backups/latest', { token })).json();
    expect(await read()).toEqual({ latest: null, stale: true });
    await put(NEW, 'cipher!');
    await put(OLD);
    await put('exports/v1/zzz.age');
    const latest = {
      key: NEW,
      takenAt: Date.UTC(2026, 0, 2),
      fileName: '2026-01-02T00-00-00Z-00000000.age',
      sizeBytes: 7,
    };
    expect(await read()).toEqual({ latest, stale: true });
    const now = new Date().toISOString().slice(0, 19).replaceAll(':', '-');
    const fresh = `exports/v1/${now}Z-00000000.age`;
    await put(fresh);
    expect(await read()).toMatchObject({ latest: { key: fresh }, stale: false });
  });

  it('takes parts for a backup only once their manifest is there, and compares times over formats', async () => {
    const { token } = await adminOf();
    const read = async (): Promise<unknown> =>
      (await send(fx.app, '/api/admin/backups/latest', { token })).json();
    await put(NEW);
    const folder = 'exports/v2/2026-01-03T00-00-00Z-00000000/';
    await put(`${folder}part-0001.age`, 'x'.repeat(600));
    expect(await read()).toMatchObject({ latest: { key: NEW } });
    await put(`${folder}manifest.json`, '{}');
    const latest = {
      key: `${folder}manifest.json`,
      takenAt: Date.UTC(2026, 0, 3),
      fileName: '2026-01-03T00-00-00Z-00000000.tar',
      // Two headers, one block and two blocks of content, and the end of the archive.
      sizeBytes: 512 * (2 + 3 + 2),
    };
    expect(await read()).toEqual({ latest, stale: true });
    await put('exports/v1/2026-01-04T00-00-00Z-00000000.age');
    expect(await read()).toMatchObject({ latest: { takenAt: Date.UTC(2026, 0, 4) } });
  });
});

describe('POST /api/admin/backups/download', () => {
  it('sends the bytes as an attachment, after an audit entry every admin sees', async () => {
    const admin = await adminOf();
    const other = await adminOf();
    await put(NEW, 'the ciphertext');
    const response = await download(admin.token, NEW);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('the ciphertext');
    expect(Object.fromEntries(response.headers)).toMatchObject({
      'cache-control': 'no-store',
      'content-type': 'application/octet-stream',
      'content-length': '14',
      'content-disposition': 'attachment; filename="2026-01-02T00-00-00Z-00000000.age"',
      'x-content-type-options': 'nosniff',
    });
    const entries = await entriesOf(admin.personId);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.subject_id).toBe(admin.personId);
    expect(JSON.parse(entries[0]?.details ?? '')).toEqual({
      takenAt: Date.UTC(2026, 0, 2),
      bytes: 14,
      sha256: HASH,
    });
    const page = await send(fx.app, '/api/admin/notices', { token: other.token });
    const { notices } = (await page.json()) as { notices: unknown[] };
    expect(notices).toContainEqual(
      expect.objectContaining({ action: 'backup.downloaded', subjectId: admin.personId }),
    );
  });

  describe('of a backup in parts', () => {
    const FOLDER = 'exports/v2/2026-01-02T00-00-00Z-00000000/';
    const KEY = `${FOLDER}manifest.json`;
    const PARTS = ['first part', 'second'];

    /** A manifest over PARTS, changed by the test, under its true hash. */
    async function putBackup(
      change: (manifest: { format: number; parts: object[] }) => void = () => {},
    ) {
      const manifest = {
        format: 2,
        parts: PARTS.map((body, i) => ({ name: `part-000${i + 1}.age`, bytes: body.length })),
      };
      change(manifest);
      const text = JSON.stringify(manifest);
      for (const [i, body] of PARTS.entries()) await put(`${FOLDER}part-000${i + 1}.age`, body);
      const sha256 = await sha256Hex(text);
      await env.BACKUPS.put(KEY, text, { customMetadata: { sha256 } });
      return { text, sha256 };
    }

    it('sends one archive of the manifest and the parts, recorded under the manifest’s hash', async () => {
      const admin = await adminOf();
      const { text, sha256 } = await putBackup();
      const response = await download(admin.token, KEY);
      expect(response.status).toBe(200);
      const size = 512 * (2 * 3 + 2);
      expect(Object.fromEntries(response.headers)).toMatchObject({
        'cache-control': 'no-store',
        'content-length': String(size),
        'content-disposition': 'attachment; filename="2026-01-02T00-00-00Z-00000000.tar"',
      });
      const archive = await response.text();
      expect(archive).toHaveLength(size);
      expect(archive.slice(512, 512 + text.length)).toBe(text);
      expect(archive.slice(512 * 3, 512 * 3 + 10)).toBe(PARTS[0]);
      expect(archive.slice(512 * 5, 512 * 5 + 6)).toBe(PARTS[1]);
      const entries = await entriesOf(admin.personId);
      expect(entries.map(({ details }) => JSON.parse(details) as unknown)).toEqual([
        { takenAt: Date.UTC(2026, 0, 2), bytes: size, sha256 },
      ]);
    });

    it.each<[string, () => Promise<unknown>]>([
      ['a part missing', () => env.BACKUPS.delete(`${FOLDER}part-0002.age`)],
      ['a part of another size', () => put(`${FOLDER}part-0001.age`, 'x')],
      ['no manifest', () => env.BACKUPS.delete(KEY)],
      ['a manifest under another hash', async () => put(KEY, (await putBackup()).text)],
      ['a manifest that is not one', () => env.BACKUPS.put(KEY, '{}')],
      ['another format', () => putBackup((m) => Object.assign(m, { format: 3 }))],
      ['parts out of order', () => putBackup((m) => m.parts.reverse())],
      [
        'a part elsewhere',
        () => putBackup((m) => Object.assign(m.parts[0] ?? {}, { name: '../../erasures/x' })),
      ],
    ])('answers 404, and records nothing, for %s', async (_label, damage) => {
      const admin = await adminOf();
      await putBackup();
      await damage();
      expect((await download(admin.token, KEY)).status).toBe(404);
      expect(await entriesOf(admin.personId)).toEqual([]);
    });

    it('refuses a part’s own key', async () => {
      const admin = await adminOf();
      await putBackup();
      const response = await download(admin.token, `${FOLDER}part-0001.age`);
      expect(await response.json()).toMatchObject({ code: 'validation_failed' });
    });
  });

  it('needs a password entered in the last five minutes', async () => {
    const admin = await adminOf(Date.now() - 6 * 60_000);
    await put(NEW);
    const response = await download(admin.token, NEW);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'reauth_required' });
    expect(await entriesOf(admin.personId)).toEqual([]);
  });

  it('answers 404, and records nothing, for a missing file or one without its hash', async () => {
    const admin = await adminOf();
    await env.BACKUPS.put(OLD, 'x');
    await put(NEW, 'x', { sha256: 'not a hash' });
    for (const key of [OLD, NEW, 'exports/v1/2026-01-03T00-00-00Z-00000000.age']) {
      expect((await download(admin.token, key)).status).toBe(404);
    }
    // The pattern of the request accepts it, but no such day exists.
    expect((await download(admin.token, NEW.replace('-01-02T', '-13-02T'))).status).toBe(404);
    expect(await entriesOf(admin.personId)).toEqual([]);
  });

  it.each(['../secret', 'erasures/v1/x', 'exports/v1/', 'exports/v1/a"b.age'])(
    'refuses the key %j before it reaches the bucket',
    async (key) => {
      const admin = await adminOf();
      const response = await download(admin.token, key);
      expect(await response.json()).toMatchObject({ code: 'validation_failed' });
    },
  );

  it('sends nothing when the audit entry cannot be written', async () => {
    const admin = await adminOf();
    await put(NEW, 'the ciphertext');
    const broken: Database = { ...fx.db, commit: () => Promise.reject(new Error('D1 is down')) };
    const app = createFixture(undefined, [], { appDb: broken });
    const response = await download(admin.token, NEW, app);
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('ciphertext');
  });
});

describe('the daily check', () => {
  const run = async (now: number) => {
    const lines: string[] = [];
    const logger = createLogger({ minLevel: 'info', sink: (_level, line) => lines.push(line) });
    const job = createFreshnessJob({ db: fx.db, backups: requireObjectReader(env, 'BACKUPS') });
    await job.run({ logger, trace: startTrace('cron', randomId()) }, now);
    return lines.map((line) => JSON.parse(line) as Record<string, unknown>);
  };

  it('reports a missing or old backup, and is silent about a recent one', async () => {
    expect(await run(0)).toEqual([
      expect.objectContaining({ event: 'backup.stale', level: 'error', ageMs: null }),
    ]);
    await put(NEW);
    const at = Date.UTC(2026, 0, 2);
    expect(await run(at + STALE_AFTER_MS)).toEqual([]);
    expect(await run(at + STALE_AFTER_MS + 1)).toEqual([
      expect.objectContaining({ event: 'backup.stale', ageMs: STALE_AFTER_MS + 1 }),
    ]);
    // Each raised a notice for every admin (D-109, answer 11); a second run the same day adds none.
    await run(at + STALE_AFTER_MS + 2);
    const notices = await fx.db.all(
      sql`SELECT occurred_at AS at, details FROM audit_log WHERE action = 'service.alert'
          AND subject_id = ${COMPONENT_IDS.backup} AND occurred_at <= ${at + STALE_AFTER_MS + 2}
          ORDER BY id`,
      z.object({ at: z.number(), details: z.string() }),
    );
    expect(notices).toEqual([
      { at: 0, details: '{"kind":"backup_missing"}' },
      { at: at + STALE_AFTER_MS + 1, details: '{"kind":"backup_missing"}' },
    ]);
  });
});
