// The audit digest chain (T0.8e, D-109) on the real D1 and bucket: the first digest covers the log,
// each later one the rows since and the previous hash; a rewritten old row is a mismatch that starts a
// new chain; a malformed object does too. The daily check reads each night's verdict once. Synthetic
// data only.
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { sha256Hex } from '../../platform/crypto/digest.ts';
import { randomId } from '../../platform/crypto/tokens.ts';
import { sql } from '../../platform/db/sql.ts';
import { requireObjectReader, requireObjectStore } from '../../platform/storage/binding.ts';
import { createFixture } from '../../testing/accounts-fixture.workerd.ts';
import { jobScope } from '../../testing/job-scope.ts';
import { COMPONENT_IDS } from './model/actions.ts';
import {
  canonicalLine,
  chainText,
  DIGEST_PREFIX,
  type Digest,
  DigestSchema,
  digestKey,
} from './model/digest.ts';
import {
  createDigestCheckJob,
  createDigestJob,
  DIGEST_STALE_AFTER_MS,
  DIGEST_VERDICT_WINDOW_MS,
} from './service/digest.ts';

const fx = createFixture();
const store = requireObjectStore(env, 'BACKUPS');
const reader = requireObjectReader(env, 'BACKUPS');
const HOUR = 60 * 60 * 1000;
let night = Date.UTC(2033, 0, 1);
const nextNight = (): number => {
  night += 10 * 24 * HOUR;
  return night;
};

beforeEach(async () => {
  const { objects } = await env.BACKUPS.list({ prefix: DIGEST_PREFIX });
  for (const { key } of objects) await env.BACKUPS.delete(key);
});

async function entry(details = '{}'): Promise<void> {
  await fx.db.run(
    sql`INSERT INTO audit_log (occurred_at, actor_id, action, subject_type, subject_id, request_id, details)
        VALUES (${Date.now()}, NULL, 'mfa.enrolled', 'person', ${randomId()}, ${randomId()}, ${details})`,
  );
}

const LogRow = z.object({
  id: z.number(),
  occurredAt: z.number(),
  actorId: z.string().nullable(),
  action: z.string(),
  subjectType: z.string(),
  subjectId: z.string(),
  requestId: z.string(),
  details: z.string(),
});
const rowsBetween = (after: number, upTo: number) =>
  fx.db.all(
    sql`SELECT id, occurred_at AS occurredAt, actor_id AS actorId, action, subject_type AS subjectType,
               subject_id AS subjectId, request_id AS requestId, details
        FROM audit_log WHERE id > ${after} AND id <= ${upTo} ORDER BY id`,
    LogRow,
  );

/** The hash recomputed here, from the model's canonical form, independent of the job. */
const expectedHash = async (prev: string | null, after: number, upTo: number) =>
  sha256Hex(chainText(prev, (await rowsBetween(after, upTo)).map(canonicalLine)));

async function digests(): Promise<Digest[]> {
  const { objects } = await env.BACKUPS.list({ prefix: DIGEST_PREFIX });
  const found: Digest[] = [];
  for (const { key } of objects.sort((a, b) => (a.key < b.key ? -1 : 1))) {
    found.push(DigestSchema.parse(await (await env.BACKUPS.get(key))?.json()));
  }
  return found;
}

async function runDigest(now: number) {
  const t = jobScope();
  await createDigestJob({ db: fx.db, store, reader }).run(t.scope, now);
  return t.events();
}

/** Rewrites an old row the way a direct database write would, the triggers lifted for this only. */
async function rewrite(id: number): Promise<void> {
  await fx.db.run(sql`DROP TRIGGER audit_log_no_update`);
  try {
    await fx.db.run(sql`UPDATE audit_log SET details = '{"rewritten":true}' WHERE id = ${id}`);
  } finally {
    await fx.db.run(
      sql`CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log
          BEGIN SELECT RAISE(ABORT, 'audit_log is append-only'); END`,
    );
  }
}

const newestId = async () =>
  (await fx.db.first(sql`SELECT MAX(id) AS id FROM audit_log`, z.object({ id: z.number() })))?.id ??
  0;

describe('the nightly digest', () => {
  it('runs after the export, and not while closed', () => {
    expect(createDigestJob({ db: fx.db, store, reader })).toMatchObject({
      name: 'audit.digest',
      schedule: '0 0 * * *',
      runsWhenClosed: false,
    });
  });

  it('chains each night to the one before, over the rows added since', async () => {
    await entry();
    await entry();
    const first = nextNight();
    expect(await runDigest(first)).toEqual([
      expect.objectContaining({ event: 'audit.digest_written', level: 'info', check: 'first' }),
    ]);
    const lastId = await newestId();
    const [one] = await digests();
    expect(one).toEqual({
      v: 1,
      takenAt: first,
      prev: null,
      fromId: 0,
      lastId,
      rows: (await rowsBetween(0, lastId)).length,
      sha256: await expectedHash(null, 0, lastId),
      allSha256: await expectedHash(null, 0, lastId),
      check: 'first',
    });

    await entry();
    await runDigest(first + 24 * HOUR);
    const two = (await digests())[1];
    expect(two).toMatchObject({ prev: one?.sha256, fromId: lastId, rows: 1, check: 'match' });
    expect(two?.sha256).toBe(await expectedHash(one?.sha256 ?? null, lastId, await newestId()));
    expect(two?.allSha256).toBe(await expectedHash(null, 0, await newestId()));

    // A night with no new rows still links, with an empty range.
    await runDigest(first + 48 * HOUR);
    expect((await digests())[2]).toMatchObject({ prev: two?.sha256, rows: 0, check: 'match' });
  });

  it('finds a rewritten old row, then starts a new chain over the log as it stands', async () => {
    await entry();
    const target = await newestId();
    await entry();
    const at = nextNight();
    await runDigest(at);
    await rewrite(target);
    await entry();

    expect(await runDigest(at + 24 * HOUR)).toEqual([
      expect.objectContaining({
        event: 'audit.digest_mismatch',
        level: 'error',
        check: 'mismatch',
      }),
    ]);
    const restarted = (await digests())[1];
    const upTo = await newestId();
    expect(restarted).toMatchObject({ prev: null, fromId: 0, lastId: upTo, check: 'mismatch' });
    expect(restarted?.sha256).toBe(await expectedHash(null, 0, upTo));

    // The next night verifies the new chain.
    await runDigest(at + 48 * HOUR);
    expect((await digests())[2]).toMatchObject({ prev: restarted?.sha256, check: 'match' });
  });

  it('still finds a rewrite of rows whose digests expired with the bucket lifecycle', async () => {
    await entry();
    const old = await newestId();
    const at = nextNight();
    await runDigest(at);
    await entry();
    await runDigest(at + 24 * HOUR);
    // The first digest is gone after 40 days: the chain now starts at one with a `prev`.
    const { objects } = await env.BACKUPS.list({ prefix: DIGEST_PREFIX });
    const first = objects.map(({ key }) => key).sort()[0] ?? '';
    await env.BACKUPS.delete(first);
    await entry();
    expect(await runDigest(at + 48 * HOUR)).toEqual([expect.objectContaining({ check: 'match' })]);
    await rewrite(old);
    expect(await runDigest(at + 72 * HOUR)).toEqual([
      expect.objectContaining({ event: 'audit.digest_mismatch', check: 'mismatch' }),
    ]);
  });

  it('treats a malformed or oversized object as a mismatch', async () => {
    await entry();
    const at = nextNight();
    await runDigest(at);
    await env.BACKUPS.put(digestKey(at + HOUR, randomId()), '{"v":1}');
    expect(await runDigest(at + 24 * HOUR)).toEqual([
      expect.objectContaining({ event: 'audit.digest_mismatch' }),
    ]);
    await env.BACKUPS.put(digestKey(at + 25 * HOUR, randomId()), 'x'.repeat(5000));
    expect(await runDigest(at + 48 * HOUR)).toEqual([
      expect.objectContaining({ check: 'mismatch' }),
    ]);
  });

  it('never overwrites a digest', async () => {
    const at = nextNight();
    const taken = { ...(await env.BACKUPS.list({ prefix: DIGEST_PREFIX })) };
    expect(taken.objects).toEqual([]);
    const fixed = 'aaaaaaaa'.padEnd(32, '0');
    await env.BACKUPS.put(digestKey(at, fixed), 'kept');
    const job = createDigestJob({
      db: fx.db,
      store: { ...store, putIfAbsent: async () => false },
      reader,
    });
    await expect(job.run(jobScope().scope, at)).rejects.toThrow('already exists');
    expect(await (await env.BACKUPS.get(digestKey(at, fixed)))?.text()).toBe('kept');
  });
});

describe('the daily digest check', () => {
  const NoticeRow = z.object({ subject_id: z.string(), details: z.string() });
  const noticesFrom = (since: number) =>
    fx.db.all(
      sql`SELECT subject_id, details FROM audit_log
          WHERE action = 'service.alert' AND occurred_at >= ${since} ORDER BY id`,
      NoticeRow,
    );
  const check = async (now: number) => {
    const t = jobScope();
    await createDigestCheckJob({ db: fx.db, backups: reader }).run(t.scope, now);
    return t.events();
  };

  it('is silent while the last night matched', async () => {
    await entry();
    const at = nextNight();
    await runDigest(at);
    expect(await check(at + 30 * 60 * 1000)).toEqual([]);
    expect(await noticesFrom(at)).toEqual([]);
  });

  it('raises one notice for a mismatch, and only on the day it was found', async () => {
    await entry();
    const target = await newestId();
    const at = nextNight();
    await runDigest(at);
    await rewrite(target);
    await runDigest(at + 24 * HOUR);
    expect(await check(at + 24 * HOUR + 30 * 60 * 1000)).toEqual([
      expect.objectContaining({ event: 'audit.digest_alert', missing: false, mismatch: true }),
    ]);
    // The next night matches again; the old mismatch is not read twice.
    await runDigest(at + 48 * HOUR);
    expect(await check(at + 48 * HOUR + 30 * 60 * 1000)).toEqual([]);
    expect(await noticesFrom(at)).toEqual([
      { subject_id: COMPONENT_IDS['audit-digest'], details: '{"kind":"audit_digest"}' },
    ]);
    expect(DIGEST_VERDICT_WINDOW_MS).toBeGreaterThan(DIGEST_STALE_AFTER_MS);
  });

  it('raises a mismatch the next day if that day’s check did not run', async () => {
    await entry();
    const target = await newestId();
    const at = nextNight();
    await runDigest(at);
    await rewrite(target);
    await runDigest(at + 24 * HOUR);
    // No check on that day (it failed); the next day's check still finds the verdict, once.
    expect(await check(at + 48 * HOUR + 30 * 60 * 1000)).toEqual([
      expect.objectContaining({ event: 'audit.digest_alert', mismatch: true }),
    ]);
    await runDigest(at + 48 * HOUR);
    expect(await check(at + 72 * HOUR + 30 * 60 * 1000)).toEqual([]);
  });

  it('raises a notice when no digest was written for 36 hours', async () => {
    const at = nextNight();
    await runDigest(at);
    expect(await check(at + DIGEST_STALE_AFTER_MS)).toEqual([]);
    expect(await check(at + DIGEST_STALE_AFTER_MS + 1)).toEqual([
      expect.objectContaining({ event: 'audit.digest_alert', missing: true }),
    ]);
  });

  it('counts an unreadable recent object as a mismatch', async () => {
    const at = nextNight();
    await runDigest(at);
    await env.BACKUPS.put(digestKey(at + 60_000, randomId()), 'not json');
    expect(await check(at + HOUR)).toEqual([
      expect.objectContaining({ event: 'audit.digest_alert', mismatch: true }),
    ]);
  });
});
