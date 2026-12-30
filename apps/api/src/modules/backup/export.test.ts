// The nightly backup in workerd (T0.8c, D-108): the real D1, the real bucket and the real encryption, and
// the parts opened again with a key made for this run. Synthetic data only.
import { env } from 'cloudflare:workers';
import { startTrace } from '@dar-alwaqar/shared';
import {
  Decrypter,
  generateHybridIdentity,
  generateX25519Identity,
  identityToRecipient,
} from 'age-encryption';
import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createAgeEncryptor } from '../../platform/crypto/age.ts';
import { sha256HexOf } from '../../platform/crypto/digest.ts';
import { randomId } from '../../platform/crypto/tokens.ts';
import { createJobRunner } from '../../platform/jobs/runner.ts';
import { NIGHTLY_EXPORT } from '../../platform/jobs/schedules.ts';
import { createLogger } from '../../platform/observability/logger.ts';
import { requireObjectStore } from '../../platform/storage/binding.ts';
import { createFixture } from '../../testing/accounts-fixture.workerd.ts';
import { seedSession } from '../../testing/harness.ts';
import { enrolledAdmin } from '../../testing/mfa-fixture.workerd.ts';
import { EXCLUDED_TABLES, INCLUDED_TABLES } from './model/format.ts';
import { readState } from './repository.ts';
import { createExportJob, type ExportDeps, RETRY_DELAYS_MS } from './service/export.ts';

const fx = createFixture();
const store = requireObjectStore(env, 'BACKUPS');
let identity = '';
let recipient = '';

beforeAll(async () => {
  // The kind `age-keygen` makes by default.
  identity = await generateHybridIdentity();
  recipient = await identityToRecipient(identity);
});

function setup(overrides: Partial<ExportDeps> = {}) {
  const lines: string[] = [];
  const waits: number[] = [];
  const alerts: number[] = [];
  const logger = createLogger({ minLevel: 'info', sink: (_level, line) => lines.push(line) });
  const job = createExportJob({
    db: fx.db,
    store,
    environment: 'staging',
    encrypt: createAgeEncryptor(recipient),
    alert: async (_scope, now) => {
      alerts.push(now);
    },
    sleep: async (ms) => {
      waits.push(ms);
    },
    ...overrides,
  });
  const run = (now: number) => job.run({ logger, trace: startTrace('cron', randomId()) }, now);
  const events = () => lines.map((line) => JSON.parse(line) as Record<string, unknown>);
  return { job, run, events, waits, alerts };
}

const keysAt = async (time: string): Promise<string[]> =>
  (await env.BACKUPS.list({ prefix: `exports/v2/${time}` })).objects.map(({ key }) => key);

async function bytesAt(key: string): Promise<{ bytes: Uint8Array; sha256: string }> {
  const object = await env.BACKUPS.get(key);
  if (object === null) throw new Error('no object');
  const bytes = new Uint8Array(await object.arrayBuffer());
  const sha256 = await sha256HexOf(bytes);
  expect(object.customMetadata).toEqual({ sha256 });
  return { bytes, sha256 };
}

const Manifest = z.strictObject({
  format: z.literal(2),
  environment: z.string(),
  takenAt: z.number(),
  migrations: z.array(z.string()),
  tables: z.array(
    z.strictObject({ name: z.string(), columns: z.array(z.string()), rows: z.number() }),
  ),
  parts: z.array(
    z.strictObject({ name: z.string(), sha256: z.string(), bytes: z.number(), rows: z.number() }),
  ),
});

/** The one backup of that time, its parts decrypted and checked against the manifest. */
async function open(time: string) {
  const keys = await keysAt(time);
  const manifestKey = keys.find((key) => key.endsWith('/manifest.json')) ?? '';
  const folder = manifestKey.slice(0, -'manifest.json'.length);
  const { bytes, sha256 } = await bytesAt(manifestKey);
  const manifest = Manifest.parse(JSON.parse(new TextDecoder().decode(bytes)));
  expect(keys.toSorted()).toEqual(
    [manifestKey, ...manifest.parts.map(({ name }) => `${folder}${name}`)].toSorted(),
  );
  const texts: string[] = [];
  for (const part of manifest.parts) {
    const stored = await bytesAt(`${folder}${part.name}`);
    expect(stored.sha256).toBe(part.sha256);
    expect(stored.bytes.length).toBe(part.bytes);
    const decrypter = new Decrypter();
    decrypter.addIdentity(identity);
    const text = await decrypter.decrypt(stored.bytes, 'text');
    expect(text.split('\n')).toHaveLength(part.rows + 1);
    texts.push(text);
  }
  const text = texts.join('');
  const lines = text
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line) as unknown);
  return { manifest, texts, text, lines, sha256 };
}

/** The tables' rows as the database holds them, and as the backup does. */
async function expectWhole({ manifest, lines }: Awaited<ReturnType<typeof open>>): Promise<number> {
  let next = 0;
  for (const table of manifest.tables) {
    const { results } = await env.DB.prepare(`SELECT * FROM ${table.name}`).all();
    const stored = results.map((row) => JSON.stringify(table.columns.map((name) => row[name])));
    const exported = lines.slice(next, next + table.rows).map((line) => JSON.stringify(line));
    expect(exported.toSorted()).toEqual(stored.toSorted());
    next += table.rows;
  }
  expect(lines).toHaveLength(next);
  return next;
}

describe('the nightly backup', () => {
  it('holds every included table, whole, and nothing that signs anyone in', async () => {
    const admin = await enrolledAdmin(fx);
    const student = await fx.account();
    await seedSession(fx.db, { personId: student.personId, role: 'student' });
    const { run, events, alerts } = setup();
    const takenAt = Date.UTC(2026, 0, 2, 0, 0, 7);
    await run(takenAt);

    const backup = await open('2026-01-02T00-00-07Z-');
    const { manifest, text, sha256 } = backup;
    expect(manifest).toMatchObject({ environment: 'staging', takenAt });
    expect(manifest.migrations[0]).toBe('0001_people.sql');
    expect(manifest.tables.map(({ name }) => name)).toEqual(
      INCLUDED_TABLES.map(({ name }) => name),
    );
    const rows = await expectWhole(backup);
    expect(text).toContain(student.loginCode);
    expect(text).toContain(admin.account.personId);

    const sessions = await env.DB.prepare('SELECT id_hash AS secret FROM sessions').all();
    const totp = await env.DB.prepare('SELECT ciphertext AS secret FROM mfa_totp').all();
    expect(sessions.results.length).toBeGreaterThan(0);
    expect(totp.results.length).toBeGreaterThan(0);
    for (const row of [...sessions.results, ...totp.results]) {
      expect(text).not.toContain(String(row['secret']));
    }
    expect(events()).toEqual([
      expect.objectContaining({ event: 'backup.written', level: 'info', rows, parts: 1, sha256 }),
    ]);
    expect(alerts).toEqual([]);
  });

  it('writes parts of a limited size, from small pages, and loses no row between them', async () => {
    for (let i = 0; i < 8; i += 1) await fx.account({ roles: ['teacher', 'parent'] });
    await setup({ maxPartBytes: 600, pageRows: 3 }).run(Date.UTC(2026, 0, 11));
    const backup = await open('2026-01-11T');
    expect(backup.texts.length).toBeGreaterThan(3);
    for (const text of backup.texts) {
      expect(new TextEncoder().encode(text).length).toBeLessThanOrEqual(600);
    }
    await expectWhole(backup);
  });

  it('gives a row longer than a part a part of its own', async () => {
    await fx.account();
    await setup({ maxPartBytes: 10 }).run(Date.UTC(2026, 0, 12));
    const backup = await open('2026-01-12T');
    expect(backup.texts).toHaveLength(await expectWhole(backup));
  });

  it('also encrypts to a classic key', async () => {
    const classic = await generateX25519Identity();
    const encrypt = createAgeEncryptor(await identityToRecipient(classic));
    const decrypter = new Decrypter();
    decrypter.addIdentity(classic);
    const opened = await decrypter.decrypt(await encrypt(new Uint8Array([1, 2])));
    expect(opened).toEqual(new Uint8Array([1, 2]));
  });

  it('stores only ciphertext, and a manifest that names nobody', async () => {
    const student = await fx.account();
    await setup().run(Date.UTC(2026, 0, 3));
    for (const key of await keysAt('2026-01-03T')) {
      const raw = (await (await env.BACKUPS.get(key))?.text()) ?? '';
      expect(raw.startsWith('age-encryption.org/v1\n')).toBe(!key.endsWith('manifest.json'));
      expect(raw).not.toContain(student.loginCode);
      expect(raw).not.toContain(student.personId);
    }
  });

  it('classifies every table and column of the migrated schema', async () => {
    const { results } = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table'",
    ).all<{ name: string }>();
    const live = results
      .map(({ name }) => name)
      .filter((name) => !name.startsWith('sqlite_') && !name.startsWith('_cf_'));
    const listed = [...INCLUDED_TABLES.map(({ name }) => name), ...Object.keys(EXCLUDED_TABLES)];
    expect(live.toSorted()).toEqual(listed.toSorted());
    for (const { name, columns } of INCLUDED_TABLES) {
      const info = await env.DB.prepare(`SELECT * FROM pragma_table_xinfo('${name}')`).all<{
        name: string;
        hidden: number;
      }>();
      // A generated column cannot be inserted again, so a backup leaves it out: only this one exists.
      const generated = info.results.filter((column) => column.hidden !== 0);
      expect(generated.map((column) => column.name)).toEqual(
        name === 'people' ? ['search_key'] : [],
      );
      const stored = info.results.filter((column) => column.hidden === 0);
      expect(stored.map((column) => column.name)).toEqual([...columns]);
    }
  });

  /** The database, with something done before its nth read. */
  const interrupted = (at: (read: number) => boolean, act: () => Promise<unknown>) => {
    let reads = 0;
    const db: ExportDeps['db'] = {
      snapshot: async (statements) => {
        reads += 1;
        if (at(reads)) await act();
        return fx.db.snapshot(statements);
      },
    };
    return db;
  };
  const rename = (personId: string) =>
    env.DB.prepare('UPDATE people SET version = version + 1 WHERE id = ?').bind(personId).run();

  it('starts again in a new folder when something was written between two parts', async () => {
    const { personId } = await fx.account();
    // People are read first, so this write comes after their page: that attempt holds an old row.
    const db = interrupted(
      (read) => read === 5,
      () => rename(personId),
    );
    const { run, events, waits, alerts } = setup({ db });
    await run(Date.UTC(2026, 0, 4));
    const keys = await keysAt('2026-01-04T');
    const folders = new Set(keys.map((key) => key.slice(0, key.lastIndexOf('/'))));
    expect(folders.size).toBe(2);
    expect(keys.filter((key) => key.endsWith('manifest.json'))).toHaveLength(1);
    expect(waits).toEqual([RETRY_DELAYS_MS[0]]);
    expect(events()).toEqual([
      expect.objectContaining({
        event: 'backup.attempt_failed',
        level: 'warn',
        attempt: 1,
        errorName: 'BackupUnevenError',
      }),
      expect.objectContaining({ event: 'backup.written' }),
    ]);
    expect(alerts).toEqual([]);
  });

  it('gives up after three uneven attempts, writes no manifest, and tells the admins itself', async () => {
    const { personId } = await fx.account();
    const at = Date.UTC(2026, 0, 13);
    const { run, waits, alerts } = setup({
      db: interrupted(
        () => true,
        () => rename(personId),
      ),
    });
    await expect(run(at)).rejects.toMatchObject({ name: 'BackupUnevenError' });
    expect(waits).toEqual([...RETRY_DELAYS_MS]);
    expect(alerts).toEqual([at]);
    const keys = await keysAt('2026-01-13T');
    expect(keys.length).toBeGreaterThanOrEqual(3);
    expect(keys.filter((key) => key.endsWith('manifest.json'))).toEqual([]);
  });

  it('keeps the first error when the notice cannot be written either', async () => {
    const { run, events } = setup({
      encrypt: null,
      alert: () => Promise.reject(new TypeError('D1 is down')),
    });
    await expect(run(Date.UTC(2026, 0, 14))).rejects.toMatchObject({ name: 'BackupKeyUnsetError' });
    expect(events()).toEqual([
      expect.objectContaining({ event: 'backup.alert_failed', errorName: 'TypeError' }),
    ]);
  });

  it('sees a write to each included table', async () => {
    const seen = new Set<string>();
    const { fingerprint } = await readState(fx.db);
    for (const { name } of INCLUDED_TABLES) {
      const db: ExportDeps['db'] = {
        snapshot: async (statements) =>
          (await fx.db.snapshot(statements)).map((rows, index) =>
            statements[index]?.text.endsWith(`FROM ${name}`) ? [{ ...rows[0], n: -1 }] : rows,
          ),
      };
      if ((await readState(db)).fingerprint !== fingerprint) seen.add(name);
    }
    expect([...seen]).toEqual(INCLUDED_TABLES.map(({ name }) => name));
  });

  it('reports a table it does not know, after writing the rest', async () => {
    await env.DB.prepare('CREATE TABLE zz_test_new (id TEXT) STRICT').run();
    await fx.account();
    try {
      const { run, events } = setup();
      await run(Date.UTC(2026, 0, 5));
      expect((await open('2026-01-05T')).manifest.parts).toHaveLength(1);
      expect(events()).toEqual([
        expect.objectContaining({ event: 'backup.written' }),
        expect.objectContaining({
          event: 'backup.incomplete',
          level: 'error',
          unclassifiedTables: ['zz_test_new'],
          changedTables: [],
          unrestorableValues: 0,
        }),
      ]);
    } finally {
      await env.DB.prepare('DROP TABLE zz_test_new').run();
    }
  });

  it('fails, tells the admins and writes nothing, without a key or with a malformed one', async () => {
    const at = Date.UTC(2026, 0, 9);
    const unset = setup({ encrypt: null });
    await expect(unset.run(at)).rejects.toMatchObject({ name: 'BackupKeyUnsetError' });
    // Waiting would not bring a key.
    expect(unset.waits).toEqual([]);
    expect(unset.alerts).toEqual([at]);
    // A key is first used for the first part, so there must be a row.
    await fx.account();
    // One character changed: the key's own checksum catches a typing mistake.
    const typo = `${recipient.slice(0, -1)}${recipient.endsWith('q') ? 'p' : 'q'}`;
    await expect(setup({ encrypt: createAgeEncryptor(typo) }).run(at)).rejects.toThrow();
    expect(await keysAt('2026-01-09T')).toEqual([]);
  });

  it('fails when an object already exists', async () => {
    const taken = { ...store, putIfAbsent: async () => false };
    await expect(setup({ store: taken }).run(Date.UTC(2026, 0, 10))).rejects.toThrow(
      'already exists',
    );
  });

  it('copies nothing while the service is closed', async () => {
    const count = async () =>
      (await env.BACKUPS.list()).objects.filter(({ key }) => key.endsWith('manifest.json')).length;
    const before = await count();
    const sink = () => {};
    await createJobRunner([setup().job], { serviceMode: 'closed', sink })({ cron: NIGHTLY_EXPORT });
    expect(await count()).toBe(before);
    await createJobRunner([setup().job], { serviceMode: 'open', sink })({ cron: NIGHTLY_EXPORT });
    expect(await count()).toBe(before + 1);
  });
});
