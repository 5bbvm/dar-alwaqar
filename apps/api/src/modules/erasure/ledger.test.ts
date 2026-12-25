// The erasure ledger (T0.8d, D-107): every erasure reaches the bucket, and a restored copy of the
// database is noticed. The bucket and the database are workerd's own.
import { env } from 'cloudflare:workers';
import { startTrace } from '@dar-alwaqar/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createErasure } from '../../app.ts';
import { randomId } from '../../platform/crypto/tokens.ts';
import { sql } from '../../platform/db/sql.ts';
import { newTraceId } from '../../platform/http/request-context.ts';
import { createLogger } from '../../platform/observability/logger.ts';
import { requireObjectStore } from '../../platform/storage/binding.ts';
import type { ObjectStore } from '../../platform/storage/object-store.ts';
import { sharedDb as db } from '../../testing/accounts-fixture.workerd.ts';
import { NO_DB_DEPS, testConfig } from '../../testing/deps.ts';
import { seedAccount } from '../../testing/harness.ts';
import { COMPONENT_IDS } from '../audit/index.ts';
import { createLedgerJob } from './index.ts';
import { ledgerKey, parseLedgerKey } from './model.ts';

const store = requireObjectStore(env, 'ERASURE_LEDGER');
const deps = { ...NO_DB_DEPS, db };
const erasure = createErasure(deps);
const events: Record<string, unknown>[] = [];

function scope() {
  const trace = startTrace('cron', newTraceId());
  const sink = (_level: string, line: string) => events.push(JSON.parse(line));
  return { trace, logger: createLogger({ minLevel: 'info', trace, sink }) };
}
const person = async () => (await seedAccount(db, { passwordHash: 'unused' })).personId;
const erase = (personId: string, mode: 'anonymise' | 'hard_delete') =>
  erasure.erasePerson(scope(), { personId, mode, actorId: null });
/** What a restore does to an erased person: the row is back as it was. */
const revive = (personId: string) =>
  db.run(sql`UPDATE people SET status = 'active', full_name = 'Synthetic Learner', gender = 'female',
                               erased_at = NULL WHERE id = ${personId}`);
const statusOf = async (personId: string) =>
  await env.DB.prepare('SELECT status FROM people WHERE id = ?').bind(personId).first('status');
const keys = () => store.listKeys('');
async function run(serviceMode: 'open' | 'closed' = 'open', target: ObjectStore = store) {
  events.length = 0;
  const config = testConfig({ serviceMode });
  await createLedgerJob({ db, config }, target).run(scope(), Date.now());
}

beforeEach(async () => {
  await db.run(sql`DELETE FROM people WHERE status <> 'active'`);
  for (const key of await keys()) await env.ERASURE_LEDGER.delete(key);
  events.length = 0;
});

describe('the ledger format', () => {
  it('reads back only the keys it writes', () => {
    const entry = { personId: randomId(), erasedAs: 'deleted' } as const;
    expect(parseLedgerKey(ledgerKey(entry))).toEqual(entry);
    for (const key of [
      'erasures/v1/',
      `erasures/v2/${entry.personId}/deleted`,
      `erasures/v1/${entry.personId}/active`,
      `erasures/v1/${entry.personId}/deleted/x`,
      `erasures/v1/${entry.personId.toUpperCase()}x/deleted`,
    ]) {
      expect(parseLedgerKey(key), key).toBeNull();
    }
  });
});

describe('the comparison while open', () => {
  it('records both kinds of erasure once, with the opaque ID and the time only', async () => {
    const [a, b] = [await person(), await person()];
    await erase(a, 'anonymise');
    await erase(b, 'hard_delete');
    await run();
    const expected = [`erasures/v1/${a}/anonymised`, `erasures/v1/${b}/deleted`].sort();
    expect(await keys()).toEqual(expected);
    const body = await (await env.ERASURE_LEDGER.get(`erasures/v1/${a}/anonymised`))?.json();
    expect(body).toEqual({ v: 1, at: expect.any(Number) });
    expect(events).toEqual([
      expect.objectContaining({ event: 'erasure.ledger_written', entries: 2 }),
    ]);
    await run();
    expect(events).toEqual([]);
    expect(await keys()).toEqual(expected);
  });

  it('never records an active person', async () => {
    await person();
    await run();
    expect(await keys()).toEqual([]);
  });

  it('reports a restored person, or a forged entry, and erases nobody', async () => {
    const since = Date.now();
    const restored = await person();
    await erase(restored, 'hard_delete');
    await run();
    await revive(restored);
    const victim = await person();
    await store.putIfAbsent(ledgerKey({ personId: victim, erasedAs: 'deleted' }), '{}');
    await run();
    expect(events).toEqual([
      expect.objectContaining({ level: 'error', event: 'erasure.ledger_difference', revived: 2 }),
    ]);
    expect(await statusOf(restored)).toBe('active');
    expect(await statusOf(victim)).toBe('active');
    // Every admin is told, once a day (D-109, maintainer's answer 11).
    await run();
    const notices = await db.all(
      sql`SELECT details FROM audit_log WHERE action = 'service.alert'
          AND subject_id = ${COMPONENT_IDS['erasure-ledger']} AND occurred_at >= ${since}`,
      z.object({ details: z.string() }),
    );
    expect(notices).toEqual([{ details: '{"kind":"erasure_ledger"}' }]);
  });

  it('says how long an erasure has waited when the bucket fails, and writes it later', async () => {
    const id = await person();
    await erase(id, 'anonymise');
    const failing: ObjectStore = {
      ...store,
      putIfAbsent: async () => {
        throw new Error('R2 is down');
      },
    };
    await expect(run('open', failing)).rejects.toThrow('R2 is down');
    expect(events).toEqual([
      expect.objectContaining({
        level: 'error',
        event: 'erasure.ledger_unwritten',
        waiting: 1,
        oldestAgeMs: expect.any(Number),
      }),
    ]);
    await run();
    expect(await keys()).toHaveLength(1);
  });

  it('stops on a key of unexpected shape, before writing anything', async () => {
    await erase(await person(), 'anonymise');
    await env.ERASURE_LEDGER.put('erasures/v1/not-ours', '');
    await expect(run()).rejects.toThrow('unexpected key');
    expect(await keys()).toEqual(['erasures/v1/not-ours']);
  });
});

describe('the comparison while closed', () => {
  it('writes nothing, however often it runs, so a lost ledger stays visible', async () => {
    await erase(await person(), 'anonymise');
    for (let times = 0; times < 3; times += 1) await run('closed');
    expect(await keys()).toEqual([]);
    expect(events).toEqual([
      expect.objectContaining({
        level: 'info',
        event: 'erasure.ledger_compared',
        revived: 0,
        missing: 1,
        unknown: 0,
      }),
    ]);
  });

  it('counts the people the restored copy has never heard of', async () => {
    await store.putIfAbsent(ledgerKey({ personId: randomId(), erasedAs: 'deleted' }), '{}');
    await run('closed');
    expect(events[0]).toMatchObject({ revived: 0, missing: 0, unknown: 1 });
  });
});
