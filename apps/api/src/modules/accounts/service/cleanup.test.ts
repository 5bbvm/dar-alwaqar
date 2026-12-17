// The daily cleanup (D-107): it removes exactly the rows sign-in would, in bounded rounds.
import { startTrace } from '@dar-alwaqar/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { sql } from '../../../platform/db/sql.ts';
import { newTraceId } from '../../../platform/http/request-context.ts';
import { createLogger } from '../../../platform/observability/logger.ts';
import { sharedDb as db } from '../../../testing/accounts-fixture.workerd.ts';
import { seedAccount, seedSession } from '../../../testing/harness.ts';
import { createAccountsRepository } from '../repository.ts';
import { createAccountsCleanup } from './cleanup.ts';

const DAY = 86_400_000;
const NOW = Date.now();
const Key = z.object({ key: z.string() });
const lines: string[] = [];
const trace = startTrace('cron', newTraceId());
const scope = {
  trace,
  logger: createLogger({ minLevel: 'info', trace, sink: (_level, line) => lines.push(line) }),
};

const throttle = (
  key: string,
  row: { updatedAt: number; delayUntil?: number; alertedAt?: number; windowStartedAt?: number },
) =>
  db.run(sql`INSERT INTO login_throttle
      (code_hmac, consecutive_failures, delay_until, window_started_at, window_failures, alerted_at, updated_at)
      VALUES (${key.padEnd(64, '0')}, 1, ${row.delayUntil ?? 0}, ${row.windowStartedAt ?? row.updatedAt}, 1,
              ${row.alertedAt ?? null}, ${row.updatedAt})`);
const throttleKeys = async () =>
  (await db.all(sql`SELECT code_hmac AS key FROM login_throttle ORDER BY code_hmac`, Key)).map(
    ({ key }) => key[0],
  );

beforeEach(async () => {
  lines.length = 0;
  await db.run(sql`DELETE FROM login_throttle`);
  await db.run(sql`DELETE FROM sessions`);
});

describe('the daily cleanup', () => {
  it('removes idle throttle rows and expired sessions, and keeps the others', async () => {
    await throttle('a', { updatedAt: NOW - 2 * DAY });
    await throttle('b', { updatedAt: NOW - DAY + 60_000 });
    await throttle('c', { updatedAt: NOW - 2 * DAY, delayUntil: NOW + 60_000 });
    await throttle('d', { updatedAt: NOW - 2 * DAY, alertedAt: NOW, windowStartedAt: NOW });
    const { personId } = await seedAccount(db, { passwordHash: 'unused' });
    await seedSession(db, { personId, role: 'student' });
    await seedSession(db, { personId, role: 'student', idleExpiresAt: NOW - 1 });
    await createAccountsCleanup({ db }).run(scope, NOW);
    expect(await throttleKeys()).toEqual(['b', 'c', 'd']);
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({
      event: 'accounts.cleaned',
      sessions: 1,
      throttleRows: 1,
      complete: true,
    });
  });

  it('works in rounds and stops at its limit, saying that rows may be left', async () => {
    for (const key of ['a', 'b', 'c', 'd', 'e']) await throttle(key, { updatedAt: NOW - 2 * DAY });
    await createAccountsCleanup({ db }, { rows: 2, rounds: 2 }).run(scope, NOW);
    expect(await throttleKeys()).toHaveLength(1);
    expect(lines[0]).toContain('"complete":false');
    await createAccountsCleanup({ db }, { rows: 2, rounds: 2 }).run(scope, NOW);
    expect(await throttleKeys()).toHaveLength(0);
    expect(lines[1]).toContain('"complete":true');
  });

  it('finds the idle throttle rows through the index', async () => {
    const statement = createAccountsRepository(db).housekeeping(NOW, 1)[1];
    if (statement === undefined) throw new Error('The throttle statement is missing.');
    // The fragment is the repository's own statement, so this explains the DELETE that runs.
    const plan = await db.all(
      sql`EXPLAIN QUERY PLAN ${statement}`,
      z.object({ detail: z.string() }),
    );
    expect(plan.map(({ detail }) => detail).join()).toContain('login_throttle_updated_at');
  });
});
