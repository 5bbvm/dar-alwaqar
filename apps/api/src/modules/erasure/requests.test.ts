// The account holder's requests (T0.8d, D-107): erasing one person while open, and after a restore,
// while closed, the preview and the reconciliation. The restore is simulated by putting the saved
// rows back. The database and the bucket are workerd's own.
import { env } from 'cloudflare:workers';
import { startTrace } from '@dar-alwaqar/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createErasure } from '../../app.ts';
import { randomId } from '../../platform/crypto/tokens.ts';
import { newTraceId } from '../../platform/http/request-context.ts';
import { createLogger } from '../../platform/observability/logger.ts';
import { requireObjectStore } from '../../platform/storage/binding.ts';
import type { ObjectStore } from '../../platform/storage/object-store.ts';
import { sharedDb as db } from '../../testing/accounts-fixture.workerd.ts';
import { NO_DB_DEPS, testConfig } from '../../testing/deps.ts';
import { type SeedOptions, seedAccount } from '../../testing/harness.ts';
import { createErasureRequestsJob, createLedgerJob } from './index.ts';
import { CLAIM_MS, DAY_MS, ledgerKey, STALE_MS } from './model.ts';
import { createErasureRequestRepository } from './repository.ts';

const d1 = env.DB;
const bucket = env.ERASURE_LEDGER;
const store = requireObjectStore(env, 'ERASURE_LEDGER');
const events: Record<string, unknown>[] = [];
const NOW = Date.now();
const MINUTE = 60_000;

/** Every table a restore puts back, parents first. */
const TABLES = ['people', 'accounts', 'account_roles', 'erasure_requests'] as const;
type Backup = Record<(typeof TABLES)[number], Record<string, unknown>[]>;

const scope = () => {
  const trace = startTrace('cron', newTraceId());
  const sink = (_level: string, line: string) => events.push(JSON.parse(line));
  return { trace, logger: createLogger({ minLevel: 'info', trace, sink }) };
};

const person = async (options: Partial<SeedOptions> = {}) =>
  (await seedAccount(db, { passwordHash: 'unused', ...options })).personId;
const admin = () => person({ roles: ['admin'] });

async function request(kind: string, values: Record<string, unknown> = {}): Promise<string> {
  const row = {
    id: randomId(),
    kind,
    created_at: NOW,
    expires_at: NOW + 60 * MINUTE,
    state: 'pending',
    ...values,
  };
  const names = Object.keys(row);
  await d1
    .prepare(
      `INSERT INTO erasure_requests (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
    )
    .bind(...Object.values(row))
    .run();
  return row.id;
}
const erase = (personId: string, values: Record<string, unknown> = {}) =>
  request('erase', { person_id: personId, mode: 'hard_delete', ...values });
const reconcile = (count: number, values: Record<string, unknown> = {}) =>
  request('reconcile', { expected_count: count, ...values });

const rowOf = (id: string) =>
  d1.prepare('SELECT * FROM erasure_requests WHERE id = ?').bind(id).first();
const outcomeOf = async (id: string) => (await rowOf(id))?.['outcome'];
const statusOf = (id: string) =>
  d1.prepare('SELECT status FROM people WHERE id = ?').bind(id).first('status');
const ledger = async () =>
  (await store.listKeys('')).map((key) => key.replace('erasures/v1/', '')).sort();

interface RunOptions {
  readonly mode?: 'open' | 'closed';
  readonly store?: ObjectStore;
  readonly perRun?: number;
  readonly now?: number;
  readonly db?: typeof db;
}
function run(options: RunOptions = {}): Promise<void> {
  const config = testConfig({ serviceMode: options.mode ?? 'open' });
  const deps = { ...NO_DB_DEPS, db: options.db ?? db, config };
  return createErasureRequestsJob(deps, options.store ?? store, {
    erasure: createErasure(deps),
    ...(options.perRun === undefined ? {} : { perRun: options.perRun }),
  }).run(scope(), options.now ?? NOW);
}
const compare = (mode: 'open' | 'closed') =>
  createLedgerJob({ db, config: testConfig({ serviceMode: mode }) }, store).run(scope(), NOW);

async function backup(): Promise<Backup> {
  const tables = {} as Backup;
  for (const table of TABLES) {
    tables[table] = (await d1.prepare(`SELECT * FROM ${table}`).all()).results;
  }
  return tables;
}
async function restore(tables: Backup): Promise<void> {
  const clear = [...TABLES].reverse().map((table) => d1.prepare(`DELETE FROM ${table}`));
  const fill = TABLES.flatMap((table) =>
    tables[table].map((row) => {
      // The database computes the search key itself.
      const { search_key: _computed, ...stored } = row;
      const names = Object.keys(stored);
      return d1
        .prepare(
          `INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
        )
        .bind(...Object.values(stored));
    }),
  );
  await d1.batch([...clear, d1.prepare('DELETE FROM retired_login_codes'), ...fill]);
}

const brokenLedger: ObjectStore = {
  ...store,
  putIfAbsent: () => Promise.reject(new Error('R2 is down')),
};
const record = (personId: string, erasedAs: 'anonymised' | 'deleted' = 'deleted') =>
  store.putIfAbsent(ledgerKey({ personId, erasedAs }), '{}');

beforeEach(async () => {
  await restore({ people: [], accounts: [], account_roles: [], erasure_requests: [] });
  for (const { key } of (await bucket.list()).objects) await bucket.delete(key);
  events.length = 0;
});

describe('erasing one person', () => {
  it('erases, records it in the ledger and the audit log, and only then says done', async () => {
    await admin();
    const child = await person();
    const id = await erase(child);
    await run();
    expect(await statusOf(child)).toBe('deleted');
    expect(await ledger()).toEqual([`${child}/deleted`]);
    expect(await rowOf(id)).toMatchObject({ state: 'done', outcome: 'erased' });
    // The audit entry carries the request's ID, which is what the operator's log line shows.
    const audit = await d1
      .prepare('SELECT actor_id, action FROM audit_log WHERE request_id = ? AND subject_id = ?')
      .bind(id, child)
      .first();
    expect(audit).toEqual({ actor_id: null, action: 'person.deleted' });
    expect(events.at(-1)).toMatchObject({
      event: 'erasure.request_finished',
      erasureRequest: id,
      outcome: 'erased',
    });
  });

  it('refuses what it cannot do, and changes nothing', async () => {
    const last = await admin();
    const child = await person();
    await d1.prepare(`UPDATE people SET updated_at = 5 WHERE id = ?`).bind(child).run();
    const unknown = await erase(randomId());
    const lastAdmin = await erase(last);
    const expired = await erase(child, { created_at: 1, expires_at: 2 });
    const malformed = await erase(child, { mode: 'everything' });
    const foreign = await request('something-new');
    const preview = await request('preview');
    await run();
    expect(await outcomeOf(unknown)).toBe('unknown_person');
    expect(await outcomeOf(lastAdmin)).toBe('no_admin_left');
    expect(await outcomeOf(expired)).toBe('expired');
    expect(await outcomeOf(malformed)).toBe('malformed');
    expect(await outcomeOf(foreign)).toBe('malformed');
    expect(await outcomeOf(preview)).toBe('service_open');
    expect([await statusOf(last), await statusOf(child)]).toEqual(['active', 'active']);
    expect(await ledger()).toEqual([]);
  });

  it('keeps one of the last two admins when both are requested, at once or in turn', async () => {
    for (const parallel of [true, false]) {
      await restore({ people: [], accounts: [], account_roles: [], erasure_requests: [] });
      const admins = [await admin(), await admin()];
      const ids = [await erase(admins[0] ?? ''), await erase(admins[1] ?? '')];
      await Promise.all(parallel ? [run(), run()] : [run()]);
      const outcomes = [await outcomeOf(ids[0] ?? ''), await outcomeOf(ids[1] ?? '')].sort();
      expect(outcomes).toEqual(['erased', 'no_admin_left']);
    }
  });

  it('erases the last admin only when the operator allowed it', async () => {
    const last = await admin();
    await erase(last, { allow_no_admin: 1 });
    await run();
    expect(await statusOf(last)).toBe('deleted');
  });

  it('erases a person once when two runs overlap', async () => {
    await admin();
    const child = await person();
    await erase(child);
    await Promise.all([run(), run(), run()]);
    const { results } = await d1
      .prepare('SELECT id FROM audit_log WHERE subject_id = ?')
      .bind(child)
      .all();
    expect(results).toHaveLength(1);
  });

  it('stops at five people a day', async () => {
    await admin();
    const ids: string[] = [];
    for (let count = 0; count < 6; count += 1) ids.push(await erase(await person()));
    await run();
    const outcomes = await Promise.all(ids.map(outcomeOf));
    expect(outcomes.filter((outcome) => outcome === 'erased')).toHaveLength(5);
    expect(outcomes.filter((outcome) => outcome === 'daily_limit')).toHaveLength(1);
  });

  it('is not done while the ledger fails, lets the next request go on, and finishes later', async () => {
    await admin();
    const [a, b] = [await person(), await person()];
    const first = await erase(a, { created_at: NOW + 1 });
    const second = await erase(b);
    const failingFor = (personId: string): ObjectStore => ({
      ...store,
      putIfAbsent: async (key, body) => {
        if (key.includes(personId)) throw new Error('R2 is down');
        return store.putIfAbsent(key, body);
      },
    });
    await expect(run({ store: failingFor(a) })).rejects.toThrow('R2 is down');
    expect(await rowOf(first)).toMatchObject({ state: 'pending', outcome: null, attempts: 1 });
    expect(await outcomeOf(second)).toBe('erased');
    // The claim holds for ten minutes; then the request is taken again and completed.
    await run({ now: NOW + 5 * MINUTE });
    expect((await rowOf(first))?.['state']).toBe('pending');
    await run({ now: NOW + CLAIM_MS + 1 });
    expect(await outcomeOf(first)).toBe('already_erased');
    expect(await ledger()).toContain(`${a}/deleted`);
  });

  it('never says refused when the person was erased, even at the limit or while closed', async () => {
    await admin();
    const child = await person();
    const id = await erase(child);
    await expect(run({ store: brokenLedger })).rejects.toThrow('R2 is down');
    expect(await statusOf(child)).toBe('deleted');
    for (let count = 0; count < 4; count += 1) await erase(await person());
    await run({ now: NOW + 1 });
    // Closed: it waits, and the ledger stays as it is.
    let now = NOW + CLAIM_MS + 1;
    await run({ mode: 'closed', now });
    expect((await rowOf(id))?.['state']).toBe('pending');
    expect(await ledger()).not.toContain(`${child}/deleted`);
    now += 5 * MINUTE;
    await run({ now });
    expect(await outcomeOf(id)).toBe('already_erased');
    expect(await ledger()).toContain(`${child}/deleted`);
  });

  it('holds the daily limit while the ledger fails', async () => {
    await admin();
    const people: string[] = [];
    for (let count = 0; count < 8; count += 1) people.push(await person());
    for (const personId of people) await erase(personId);
    await expect(run({ store: brokenLedger })).rejects.toThrow('R2 is down');
    const statuses = await Promise.all(people.map(statusOf));
    expect(statuses.filter((status) => status === 'deleted')).toHaveLength(5);
  });

  it('gives a place back when nobody was erased', async () => {
    await admin();
    for (let count = 0; count < 5; count += 1) await erase(randomId());
    await run();
    const id = await erase(await person());
    await run();
    expect(await outcomeOf(id)).toBe('erased');
  });

  it('expires a request that never began, even when a killed run had claimed it', async () => {
    await admin();
    const child = await person();
    const id = await erase(child, { created_at: 1, expires_at: 2, claimed_at: 1 });
    const begun = await erase(child, {
      claimed_at: 1,
      started_at: NOW - STALE_MS,
      progress_at: NOW - STALE_MS,
    });
    await run();
    expect([await outcomeOf(id), await outcomeOf(begun)]).toEqual(['expired', 'expired']);
    expect(await statusOf(child)).toBe('active');
  });

  it('ignores a run whose claim another run has taken over', async () => {
    const repo = createErasureRequestRepository(db);
    const id = await request('preview');
    expect(await repo.claim(id, NOW)).toBe(true);
    const later = NOW + CLAIM_MS + 1;
    expect(await repo.claim(id, later)).toBe(true);
    await repo.done(id, NOW, 'previewed', later);
    expect(await repo.start(id, NOW)).toBe(false);
    expect((await rowOf(id))?.['state']).toBe('pending');
    expect(await repo.holds(id, later)).toBe(true);
  });

  it('gives up after five runs without a result', async () => {
    await admin();
    const id = await erase(await person(), { attempts: 5 });
    await run();
    expect(await outcomeOf(id)).toBe('failed');
  });

  it('deletes a request a day after it finished', async () => {
    const old = await request('erase', { state: 'done', finished_at: NOW - DAY_MS - 1 });
    const recent = await request('erase', { state: 'done', finished_at: NOW - DAY_MS + MINUTE });
    await run();
    expect(await rowOf(old)).toBeNull();
    expect(await rowOf(recent)).not.toBeNull();
  });
});

describe('after a restore, while closed', () => {
  /** Two people erased and recorded, then the copy from before comes back. */
  async function restored() {
    const keeper = await admin();
    const [a, b, untouched] = [await person(), await person(), await person()];
    const before = await backup();
    await erase(a);
    await erase(b, { mode: 'anonymise' });
    await run();
    await restore(before);
    expect([await statusOf(a), await statusOf(b)]).toEqual(['active', 'active']);
    return { keeper, a, b, untouched };
  }

  it('previews without erasing, then erases exactly the same people in the same way', async () => {
    const { keeper, a, b, untouched } = await restored();
    const preview = await request('preview');
    await run({ mode: 'closed' });
    expect(await rowOf(preview)).toMatchObject({
      state: 'done',
      outcome: 'previewed',
      ledger_entries: 2,
      to_erase: 2,
      missing: 0,
      unknown: 0,
      no_admin_left: 0,
    });
    expect(await statusOf(a)).toBe('active');
    const apply = await reconcile(2);
    await run({ mode: 'closed' });
    expect(await rowOf(apply)).toMatchObject({ state: 'done', outcome: 'reconciled', erased: 2 });
    expect([await statusOf(a), await statusOf(b)]).toEqual(['deleted', 'anonymised']);
    expect([await statusOf(keeper), await statusOf(untouched)]).toEqual(['active', 'active']);
    const names = await d1.prepare('SELECT full_name FROM people WHERE id IN (?, ?)').bind(a, b);
    expect((await names.all()).results).toEqual([{ full_name: null }, { full_name: null }]);
    const second = await request('preview');
    await run({ mode: 'closed' });
    expect(await rowOf(second)).toMatchObject({ to_erase: 0, missing: 0 });
  });

  it('refuses a count that is not the one the operator saw', async () => {
    const { a } = await restored();
    for (const count of [0, 1, 3]) {
      const id = await reconcile(count);
      await run({ mode: 'closed' });
      expect(await outcomeOf(id)).toBe('count_changed');
    }
    expect(await statusOf(a)).toBe('active');
  });

  it('still shows a lost ledger after several runs, and needs both confirmations', async () => {
    const keeper = await admin();
    const child = await person();
    await erase(child);
    await run();
    await bucket.delete(ledgerKey({ personId: child, erasedAs: 'deleted' }));
    for (let times = 0; times < 3; times += 1) await compare('closed');
    const preview = await request('preview');
    await run({ mode: 'closed' });
    expect(await rowOf(preview)).toMatchObject({ ledger_entries: 0, to_erase: 0, missing: 1 });
    const refusals: unknown[] = [];
    for (const allow of [{}, { allow_empty_ledger: 1 }]) {
      const id = await reconcile(0, allow);
      await run({ mode: 'closed' });
      refusals.push(await outcomeOf(id));
    }
    expect(refusals).toEqual(['ledger_empty', 'missing_from_ledger']);
    expect(await ledger()).toEqual([]);
    const apply = await reconcile(0, { allow_empty_ledger: 1, expected_missing: 1 });
    await run({ mode: 'closed' });
    expect(await outcomeOf(apply)).toBe('reconciled');
    expect(await ledger()).toEqual([`${child}/deleted`]);
    expect(await statusOf(keeper)).toBe('active');
  });

  it('needs its own confirmation to leave no admin', async () => {
    const [first, second] = [await admin(), await admin()];
    const before = await backup();
    await erase(first);
    await run();
    await restore({
      ...before,
      accounts: before.accounts.filter((row) => row['person_id'] !== second),
      account_roles: before.account_roles.filter((row) => row['person_id'] !== second),
    });
    const refused = await reconcile(1);
    await run({ mode: 'closed' });
    expect(await rowOf(refused)).toMatchObject({ outcome: 'no_admin_left', no_admin_left: 1 });
    expect(await statusOf(first)).toBe('active');
    const allowed = await reconcile(1, { allow_no_admin: 1 });
    await run({ mode: 'closed' });
    expect(await outcomeOf(allowed)).toBe('reconciled');
  });

  it('goes on over several runs, and after a run that was killed half way', async () => {
    await admin();
    const people = [await person(), await person(), await person(), await person(), await person()];
    for (const personId of people) {
      await store.putIfAbsent(ledgerKey({ personId, erasedAs: 'deleted' }), '{}');
    }
    const id = await reconcile(5, { expires_at: NOW + MINUTE });
    // The first run dies after two erasures.
    let commits = 0;
    const dying: typeof db = {
      ...db,
      commit: async (statements) => {
        if (statements.length > 2) commits += 1;
        if (commits > 2) throw new Error('killed');
        return db.commit(statements);
      },
    };
    await expect(run({ mode: 'closed', db: dying, perRun: 3 })).rejects.toThrow('killed');
    const left = async () => {
      const statuses = await Promise.all(people.map(statusOf));
      return statuses.filter((status) => status === 'active').length;
    };
    expect(await left()).toBe(3);
    // Long after it would have expired, the work that began is finished.
    let now = NOW + 50 * MINUTE;
    await run({ mode: 'closed', perRun: 2, now });
    expect(await left()).toBe(1);
    expect((await rowOf(id))?.['state']).toBe('pending');
    now += 5 * MINUTE;
    await run({ mode: 'closed', perRun: 2, now });
    expect(await left()).toBe(0);
    expect(await outcomeOf(id)).toBe('reconciled');
  });

  it('never runs a request the restore brought back', async () => {
    await admin();
    const child = await person();
    const revived = [
      await erase(child),
      await reconcile(1, { claimed_at: NOW - CLAIM_MS - 1, started_at: NOW - CLAIM_MS - 1 }),
      await request('preview', { created_at: NOW - 1 }),
    ];
    await store.putIfAbsent(ledgerKey({ personId: child, erasedAs: 'deleted' }), '{}');
    const preview = await request('preview');
    await run({ mode: 'closed' });
    expect(await Promise.all(revived.map(outcomeOf))).toEqual([
      'superseded',
      'superseded',
      'superseded',
    ]);
    expect(await outcomeOf(preview)).toBe('previewed');
    expect(await statusOf(child)).toBe('active');
  });

  it('never lets an old or unconfirmed reconciliation act before the first preview', async () => {
    const keeper = await admin();
    const [a, b] = [await person(), await person()];
    await erase(b);
    await run();
    await bucket.delete(ledgerKey({ personId: b, erasedAs: 'deleted' }));
    await record(a);
    const old = NOW - STALE_MS;
    const revived = [
      // Begun long ago, begun just now without the confirmation, and claimed but never begun.
      await reconcile(5, {
        expected_missing: 1,
        started_at: old,
        progress_at: old,
        expires_at: old + 1,
        created_at: old,
      }),
      await reconcile(5, { started_at: NOW - MINUTE, progress_at: NOW - MINUTE }),
      await reconcile(1, {
        expected_missing: 1,
        claimed_at: old,
        expires_at: old + 1,
        created_at: old,
      }),
    ];
    await run({ mode: 'closed' });
    const outcomes = await Promise.all(revived.map(outcomeOf));
    expect(outcomes).toEqual(['expired', 'missing_from_ledger', 'expired']);
    expect([await statusOf(a), await statusOf(keeper)]).toEqual(['active', 'active']);
    expect(await ledger()).toEqual([`${a}/deleted`]);
  });

  it('stops a reconciliation that would go on with more people than were confirmed', async () => {
    await admin();
    const people = [await person(), await person()];
    for (const personId of people) await record(personId);
    const id = await reconcile(1, { started_at: NOW - MINUTE, progress_at: NOW - MINUTE });
    await run({ mode: 'closed' });
    expect(await outcomeOf(id)).toBe('count_changed');
    expect(await Promise.all(people.map(statusOf))).toEqual(['active', 'active']);
  });

  it('is finished only when a fresh comparison agrees', async () => {
    await admin();
    const [a, late] = [await person(), await person()];
    await record(a);
    let lists = 0;
    const growing: ObjectStore = {
      ...store,
      listKeys: async (prefix) => {
        lists += 1;
        if (lists === 2) await record(late);
        return store.listKeys(prefix);
      },
    };
    const id = await reconcile(1);
    await run({ mode: 'closed', store: growing });
    expect(await statusOf(a)).toBe('deleted');
    expect((await rowOf(id))?.['state']).toBe('pending');
  });

  it('goes on for as many runs as it needs', async () => {
    await admin();
    const people: string[] = [];
    for (let count = 0; count < 8; count += 1) people.push(await person());
    for (const personId of people) await record(personId);
    const id = await reconcile(8);
    for (let times = 0; times < 8; times += 1) {
      await run({ mode: 'closed', perRun: 1, now: NOW + times * 5 * MINUTE });
    }
    expect(await rowOf(id)).toMatchObject({ outcome: 'reconciled', erased: 8 });
  });

  it('refuses more missing entries than the operator accepted', async () => {
    await admin();
    const people = [await person(), await person()];
    for (const personId of people) await erase(personId);
    await run();
    for (const { key } of (await bucket.list()).objects) await bucket.delete(key);
    await record(await person());
    const id = await reconcile(1, { expected_missing: 1 });
    await run({ mode: 'closed' });
    expect(await outcomeOf(id)).toBe('missing_from_ledger');
    expect(await ledger()).toHaveLength(1);
  });

  it('does not expire while it keeps erasing', async () => {
    await admin();
    const people = [await person(), await person(), await person()];
    for (const personId of people) await record(personId);
    const id = await reconcile(3);
    for (const minutes of [0, 40, 80]) {
      await run({ mode: 'closed', perRun: 1, now: NOW + minutes * MINUTE });
    }
    expect(await outcomeOf(id)).toBe('reconciled');
  });

  it('stops between two people when a newer preview cancels it', async () => {
    await admin();
    const people = [await person(), await person(), await person()];
    for (const personId of people) await record(personId);
    const id = await reconcile(3);
    const cancelling: typeof db = {
      ...db,
      run: async (statement) => {
        const changed = await db.run(statement);
        if (statement.text.includes('erased = erased + 1')) {
          await createErasureRequestRepository(db).cancelOthers(randomId(), NOW);
        }
        return changed;
      },
    };
    await run({ mode: 'closed', db: cancelling });
    const statuses = await Promise.all(people.map(statusOf));
    expect(statuses.filter((status) => status === 'deleted')).toHaveLength(1);
    expect(await outcomeOf(id)).toBe('superseded');
  });

  it('repeats the stronger erasure, and shows where only the weaker one is left', async () => {
    await admin();
    const [both, weak] = [await person(), await person()];
    await erase(weak, { mode: 'anonymise' });
    await run();
    await record(weak);
    await record(both, 'anonymised');
    await record(both);
    // Whatever order the bucket lists the two entries in.
    const reversed: ObjectStore = {
      ...store,
      listKeys: async (prefix) => (await store.listKeys(prefix)).reverse(),
    };
    const preview = await request('preview');
    await run({ mode: 'closed', store: reversed });
    expect(await rowOf(preview)).toMatchObject({ to_erase: 1, weaker: 1 });
    await reconcile(1);
    await run({ mode: 'closed', store: reversed });
    expect(await statusOf(both)).toBe('deleted');
  });

  it('refuses to erase a single person while closed, and to reconcile while open', async () => {
    const { a } = await restored();
    const single = await erase(a);
    await run({ mode: 'closed' });
    expect(await outcomeOf(single)).toBe('service_closed');
    const open = await reconcile(2);
    await run({ mode: 'open' });
    expect(await outcomeOf(open)).toBe('service_open');
    expect(await statusOf(a)).toBe('active');
  });

  it('waits for the migration when the copy is older than the table', async () => {
    const older: typeof db = {
      ...db,
      first: async (statement, row) =>
        statement.text.includes('sqlite_master')
          ? row.parse({ count: 0 })
          : db.first(statement, row),
      commit: () => Promise.reject(new Error('no such table')),
    };
    await run({ mode: 'closed', db: older });
    expect(events).toEqual([
      expect.objectContaining({ event: 'erasure.requests_not_migrated', level: 'warn' }),
    ]);
  });
});
