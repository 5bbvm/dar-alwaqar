// The erasure service's rules (D-070, D-089): the two transitions the contract states, everything else
// refused fail-closed with no audit row, one batch, and the race the erasure's audit subject guards
// (R1). The scans over every table are in erasure-scan.test.ts.
import { startTrace } from '@dar-alwaqar/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Database } from '../../platform/db/database.ts';
import { sql } from '../../platform/db/sql.ts';
import type { ErasureParticipant } from '../../platform/erasure/participant.ts';
import { createLogger } from '../../platform/observability/logger.ts';
import { sharedDb } from '../../testing/accounts-fixture.workerd.ts';
import { createTestTables } from '../../testing/erasure-scan.workerd.ts';
import {
  erasureService,
  marker,
  plant,
  type Scenario,
  withHistory,
} from '../../testing/erasure-scenario.workerd.ts';
import { createErasureService, ErasureRefusedError } from './index.ts';

beforeAll(async () => {
  await createTestTables();
});

const Row = z.record(z.string(), z.unknown());

/** Every row of the tables an erasure may touch, for one scenario: the "unchanged" snapshot. */
async function snapshot(s: Scenario): Promise<unknown> {
  const people = [s.subjectId, s.actorId, s.otherId];
  const read = (query: ReturnType<typeof sql>) => sharedDb.all(query, Row);
  return {
    people: await read(
      sql`SELECT id, status, full_name, gender, erased_at, updated_at FROM people
          WHERE id IN ${sql.list(people)} ORDER BY id`,
    ),
    accounts: await read(sql`SELECT * FROM accounts WHERE person_id = ${s.subjectId}`),
    roles: await read(
      sql`SELECT * FROM account_roles WHERE person_id = ${s.subjectId} ORDER BY role`,
    ),
    sessions: await read(sql`SELECT * FROM sessions WHERE person_id = ${s.subjectId}`),
    throttle: await read(sql`SELECT * FROM login_throttle ORDER BY code_hmac`),
    retired: await read(sql`SELECT * FROM retired_login_codes ORDER BY code`),
    attendance: await read(sql`SELECT * FROM zz_test_attendance ORDER BY id`),
    audit: await read(sql`SELECT * FROM audit_log ORDER BY id`),
  };
}

const auditCount = async (): Promise<number> =>
  (await sharedDb.first(sql`SELECT count(*) AS n FROM audit_log`, z.object({ n: z.number() })))
    ?.n ?? -1;

describe('the transitions', () => {
  it('refuses an unknown person, writing nothing', async () => {
    const before = await auditCount();
    await expect(
      erasureService(withHistory).run({
        personId: 'f'.repeat(32),
        mode: 'anonymise',
        actorId: null,
      }),
    ).rejects.toMatchObject({ name: 'ErasureRefusedError', reason: 'unknown_person' });
    expect(await auditCount()).toBe(before);
  });

  it.each([
    ['anonymise', 'anonymise'],
    ['anonymise', 'hard_delete'],
    ['hard_delete', 'anonymise'],
    ['hard_delete', 'hard_delete'],
  ] as const)(
    'refuses any step after %s (here %s): only active people can be erased, fail closed',
    async (first, second) => {
      const planted = await plant();
      const { run } = erasureService(withHistory);
      await run({ personId: planted.subjectId, mode: first, actorId: planted.actorId });
      const before = await snapshot(planted);
      await expect(
        run({ personId: planted.subjectId, mode: second, actorId: planted.actorId }),
      ).rejects.toThrow(ErasureRefusedError);
      await expect(
        run({ personId: planted.subjectId, mode: second, actorId: planted.actorId }),
      ).rejects.toMatchObject({ reason: 'transition_not_allowed' });
      // No participant ran, no row changed, and no audit row was written.
      expect(await snapshot(planted)).toEqual(before);
    },
  );

  it('records a maintenance erasure with no actor', async () => {
    const planted = await plant();
    await erasureService(withHistory).run({
      personId: planted.subjectId,
      mode: 'anonymise',
      actorId: null,
    });
    const entry = await sharedDb.first(
      sql`SELECT actor_id FROM audit_log WHERE subject_id = ${planted.subjectId}
          AND action = 'person.anonymised'`,
      z.object({ actor_id: z.string().nullable() }),
    );
    expect(entry).toEqual({ actor_id: null });
  });

  it('takes its time from the caller, and stamps the person and the entry with it', async () => {
    const planted = await plant();
    await erasureService(withHistory).run(
      { personId: planted.subjectId, mode: 'hard_delete', actorId: null },
      1_700_000_000_123,
    );
    expect(
      (
        await sharedDb.first(
          sql`SELECT erased_at AS t FROM people WHERE id = ${planted.subjectId}`,
          z.object({ t: z.number() }),
        )
      )?.t,
    ).toBe(1_700_000_000_123);
    expect(
      (
        await sharedDb.first(
          sql`SELECT occurred_at AS t FROM audit_log
              WHERE subject_id = ${planted.subjectId} AND action = 'person.deleted'`,
          z.object({ t: z.number() }),
        )
      )?.t,
    ).toBe(1_700_000_000_123);
  });
});

describe('one batch (R1)', () => {
  it('rolls everything back when a participant statement fails: no audit row, nothing erased', async () => {
    const planted = await plant();
    const broken: ErasureParticipant = {
      name: 'audit',
      columns: [],
      anonymise: () => Promise.resolve([sql`INSERT INTO accounts (person_id) VALUES (NULL)`]),
      hardDelete: () => Promise.resolve([sql`INSERT INTO accounts (person_id) VALUES (NULL)`]),
    };
    const before = await snapshot(planted);
    await expect(
      erasureService([...withHistory.filter((p) => p.name === 'accounts'), broken]).run({
        personId: planted.subjectId,
        mode: 'anonymise',
        actorId: planted.actorId,
      }),
    ).rejects.toThrow();
    expect(await snapshot(planted)).toEqual(before);
  });

  it.each([
    ['anonymise', 'deleted', 'a rival hard delete'],
    ['hard_delete', 'anonymised', 'a rival anonymisation'],
    ['anonymise', 'anonymised', 'a rival anonymisation at another time'],
  ] as const)(
    'a %s fails and changes nothing more when %s lands between the read and the commit',
    async (mode, rival, _label) => {
      const planted = await plant();
      let raced = false;
      const once: Database = {
        ...sharedDb,
        commit: async (statements) => {
          if (!raced) {
            raced = true;
            await sharedDb.run(
              sql`UPDATE people SET status = ${rival}, full_name = NULL, gender = NULL,
                                    erased_at = 5, updated_at = 5
                  WHERE id = ${planted.subjectId} AND status = 'active'`,
            );
          }
          return sharedDb.commit(statements);
        },
      };
      const before = (await snapshot(planted)) as Record<string, unknown>;
      await expect(
        erasureService(withHistory, once).run({
          personId: planted.subjectId,
          mode,
          actorId: planted.actorId,
        }),
      ).rejects.toThrow(/NOT NULL/);
      const after = (await snapshot(planted)) as {
        people: Record<string, unknown>[];
      } & Record<string, unknown>;
      // The rival's write stands, and nothing else moved: accounts, roles, sessions, the throttle row,
      // the test tables, the retired codes and the audit log are exactly as they were.
      expect(after.people.find((row) => row['id'] === planted.subjectId)).toMatchObject({
        status: rival,
        erased_at: 5,
      });
      expect({ ...after, people: null }).toEqual({ ...before, people: null });
    },
  );

  it('constructs only with unique participant names that are machine names', () => {
    const named = (name: string): ErasureParticipant => ({
      name,
      columns: [],
      anonymise: () => Promise.resolve([]),
      hardDelete: () => Promise.resolve([]),
    });
    expect(() => createErasureService({ db: sharedDb }, [named('audit'), named('audit')])).toThrow(
      'same name',
    );
    expect(() => createErasureService({ db: sharedDb }, [named('Synthetic Name')])).toThrow(
      'not a machine name',
    );
    expect(() => createErasureService({ db: sharedDb }, [])).not.toThrow();
    expect(() => createErasureService({ db: sharedDb }, [named('a-new-module')])).not.toThrow();
  });
});

describe('what the erasure logs', () => {
  it('writes one typed event with the opaque ID, the mode and a count, and nothing about the person', async () => {
    const planted = await plant();
    const { lines, run } = erasureService(withHistory);
    await run({ personId: planted.subjectId, mode: 'anonymise', actorId: planted.actorId });
    const parsed = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(parsed).toHaveLength(1);
    expect(Object.keys(parsed[0] ?? {}).sort()).toEqual(
      ['event', 'level', 'mode', 'personId', 'statements'].sort(),
    );
    expect(parsed[0]).toMatchObject({ event: 'person.erased', mode: 'anonymise' });
    for (const value of planted.values) expect(lines.join('')).not.toContain(value);
  });

  it('does not log a refused erasure', async () => {
    const lines: string[] = [];
    const logger = createLogger({ minLevel: 'debug', sink: (_l, line) => lines.push(line) });
    const service = createErasureService({ db: sharedDb }, withHistory);
    await expect(
      service.erasePerson(
        { trace: startTrace('maintenance', 'a'.repeat(32)), logger },
        {
          personId: marker('nobody').padEnd(32, '0').slice(0, 32),
          mode: 'anonymise',
          actorId: null,
        },
      ),
    ).rejects.toThrow(ErasureRefusedError);
    expect(lines).toEqual([]);
  });
});
