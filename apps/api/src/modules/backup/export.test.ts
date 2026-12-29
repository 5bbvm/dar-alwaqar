// The nightly backup in workerd (T0.8c, D-108): the real D1, the real bucket and the real encryption, and
// the file opened again with a key made for this run. Synthetic data only.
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
import { createExportJob, type ExportDeps } from './service/export.ts';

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
  const logger = createLogger({ minLevel: 'info', sink: (_level, line) => lines.push(line) });
  const job = createExportJob({
    db: fx.db,
    store,
    environment: 'staging',
    encrypt: createAgeEncryptor(recipient),
    ...overrides,
  });
  const run = (now: number) => job.run({ logger, trace: startTrace('cron', randomId()) }, now);
  const events = () => lines.map((line) => JSON.parse(line) as Record<string, unknown>);
  return { job, run, events };
}

const keysAt = async (time: string): Promise<string[]> =>
  (await env.BACKUPS.list({ prefix: `exports/v1/${time}` })).objects.map(({ key }) => key);

async function open(key: string): Promise<{ text: string; lines: unknown[]; sha256: string }> {
  const object = await env.BACKUPS.get(key);
  if (object === null) throw new Error('no object');
  const bytes = new Uint8Array(await object.arrayBuffer());
  const sha256 = await sha256HexOf(bytes);
  expect(object.customMetadata).toEqual({ sha256 });
  const decrypter = new Decrypter();
  decrypter.addIdentity(identity);
  const text = await decrypter.decrypt(bytes, 'text');
  const lines = text
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line) as unknown);
  return { text, lines, sha256 };
}

const Header = z.strictObject({
  format: z.literal(1),
  environment: z.string(),
  takenAt: z.number(),
  migrations: z.array(z.string()),
  tables: z.array(
    z.strictObject({ name: z.string(), columns: z.array(z.string()), rows: z.number() }),
  ),
});

describe('the nightly backup', () => {
  it('holds every included table, whole, and nothing that signs anyone in', async () => {
    const admin = await enrolledAdmin(fx);
    const student = await fx.account();
    await seedSession(fx.db, { personId: student.personId, role: 'student' });
    const { run, events } = setup();
    const takenAt = Date.UTC(2026, 0, 2, 0, 0, 7);
    await run(takenAt);

    const keys = await keysAt('2026-01-02T00-00-07Z-');
    expect(keys).toHaveLength(1);
    const { text, lines, sha256 } = await open(keys[0] ?? '');
    const header = Header.parse(lines[0]);
    expect(header).toMatchObject({ environment: 'staging', takenAt });
    expect(header.migrations[0]).toBe('0001_people.sql');
    expect(header.tables.map(({ name }) => name)).toEqual(INCLUDED_TABLES.map(({ name }) => name));

    // Every row of every table, exactly as the database holds it, in the header's order.
    let next = 1;
    for (const table of header.tables) {
      const { results } = await env.DB.prepare(`SELECT * FROM ${table.name}`).all();
      const stored = results.map((row) => JSON.stringify(table.columns.map((name) => row[name])));
      const exported = lines.slice(next, next + table.rows).map((line) => JSON.stringify(line));
      expect(exported.toSorted()).toEqual(stored.toSorted());
      next += table.rows;
    }
    expect(lines[next]).toEqual({ end: true, rows: next - 1 });
    expect(lines).toHaveLength(next + 1);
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
      expect.objectContaining({ event: 'backup.written', level: 'info', rows: next - 1, sha256 }),
    ]);
  });

  it('also encrypts to a classic key', async () => {
    const classic = await generateX25519Identity();
    const encrypt = createAgeEncryptor(await identityToRecipient(classic));
    const decrypter = new Decrypter();
    decrypter.addIdentity(classic);
    const opened = await decrypter.decrypt(await encrypt(new Uint8Array([1, 2])));
    expect(opened).toEqual(new Uint8Array([1, 2]));
  });

  it('stores only ciphertext', async () => {
    const student = await fx.account();
    await setup().run(Date.UTC(2026, 0, 3));
    const [key = ''] = await keysAt('2026-01-03T');
    const raw = await (await env.BACKUPS.get(key))?.text();
    expect(raw?.startsWith('age-encryption.org/v1\n')).toBe(true);
    expect(raw).not.toContain(student.loginCode);
    expect(raw).not.toContain('people');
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

  it('reads everything in one transaction', async () => {
    let batches = 0;
    const outside = () => Promise.reject(new Error('a read outside the batch'));
    const db: typeof fx.db = {
      ...fx.db,
      all: outside,
      first: outside,
      snapshot: (statements) => {
        batches += 1;
        return fx.db.snapshot(statements);
      },
    };
    await setup({ db }).run(Date.UTC(2026, 0, 4));
    expect(batches).toBe(1);
  });

  it('reports a table it does not know, after writing the rest', async () => {
    await env.DB.prepare('CREATE TABLE zz_test_new (id TEXT) STRICT').run();
    try {
      const { run, events } = setup();
      await run(Date.UTC(2026, 0, 5));
      expect(await keysAt('2026-01-05T')).toHaveLength(1);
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

  it('warns from half the size limit, and writes nothing above it', async () => {
    await fx.account();
    const first = setup();
    await first.run(Date.UTC(2026, 0, 6));
    const size = first.events()[0]?.['plaintextBytes'] as number;
    const near = setup({ maxPlaintextBytes: size + 100 });
    await near.run(Date.UTC(2026, 0, 7));
    expect(near.events()[0]).toMatchObject({ event: 'backup.written', level: 'warn' });
    await expect(
      setup({ maxPlaintextBytes: size - 100 }).run(Date.UTC(2026, 0, 8)),
    ).rejects.toMatchObject({ name: 'BackupTooLargeError' });
    expect(await keysAt('2026-01-08T')).toEqual([]);
  });

  it('fails, and writes nothing, without a key or with a malformed one', async () => {
    const at = Date.UTC(2026, 0, 9);
    await expect(setup({ encrypt: null }).run(at)).rejects.toMatchObject({
      name: 'BackupKeyUnsetError',
    });
    // One character changed: the key's own checksum catches a typing mistake.
    const typo = `${recipient.slice(0, -1)}${recipient.endsWith('q') ? 'p' : 'q'}`;
    await expect(setup({ encrypt: createAgeEncryptor(typo) }).run(at)).rejects.toThrow();
    expect(await keysAt('2026-01-09T')).toEqual([]);
  });

  it('fails when the object already exists', async () => {
    const taken = { ...store, putIfAbsent: async () => false };
    await expect(setup({ store: taken }).run(Date.UTC(2026, 0, 10))).rejects.toThrow(
      'already exists',
    );
  });

  it('copies nothing while the service is closed', async () => {
    const count = async () => (await env.BACKUPS.list()).objects.length;
    const before = await count();
    const sink = () => {};
    await createJobRunner([setup().job], { serviceMode: 'closed', sink })({ cron: NIGHTLY_EXPORT });
    expect(await count()).toBe(before);
    await createJobRunner([setup().job], { serviceMode: 'open', sink })({ cron: NIGHTLY_EXPORT });
    expect(await count()).toBe(before + 1);
  });
});
