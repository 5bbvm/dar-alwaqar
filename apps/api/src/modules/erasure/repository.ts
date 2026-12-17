// Persistence for `erasure_requests` (T0.8d, D-107). A request is claimed with a guarded UPDATE, so two
// overlapping cron runs never work on the same one, and a claim left by a killed run can be taken
// again after ten minutes: everything a request does is safe to repeat.
import { z } from 'zod';
import type { Database } from '../../platform/db/database.ts';
import { sql } from '../../platform/db/sql.ts';
import {
  CLAIM_MS,
  type Counts,
  DAY_MS,
  type ErasureRequestRow,
  ErasureRequestRowSchema,
  type Outcome,
  type RequestState,
} from './model.ts';

const IdRow = z.object({ id: z.string() });
const CountRow = z.object({ count: z.number() });

export function createErasureRequestRepository(db: Database) {
  const finish = (
    id: string,
    claimedAt: number,
    state: RequestState,
    outcome: Outcome,
    now: number,
  ) =>
    db.run(
      sql`UPDATE erasure_requests SET state = ${state}, outcome = ${outcome}, finished_at = ${now}
          WHERE id = ${id} AND state = 'pending' AND claimed_at = ${claimedAt}`,
    );
  return {
    /** Whether migration 0008 ran: a restored copy can be older than the table. */
    async isMigrated(): Promise<boolean> {
      const found = await db.first(
        sql`SELECT count(*) AS count FROM sqlite_master
            WHERE type = 'table' AND name = 'erasure_requests'`,
        CountRow,
      );
      return found?.count === 1;
    },

    /**
     * Finished rows go after a day. Whatever has not begun in time expires, claimed or not: a killed
     * run's claim, or one that a restore brought back, must not keep an old request alive.
     */
    async tidy(now: number): Promise<void> {
      await db.commit([
        sql`DELETE FROM erasure_requests WHERE finished_at < ${now - DAY_MS}`,
        sql`UPDATE erasure_requests SET state = 'refused', outcome = 'expired', finished_at = ${now}
            WHERE state = 'pending' AND started_at IS NULL AND expires_at <= ${now}`,
      ]);
    },

    /**
     * The waiting requests. A preview comes first, the newest before the others: it cancels every
     * other request, so one that a restore brought back never runs before it.
     */
    async waiting(now: number): Promise<string[]> {
      const rows = await db.all(
        sql`SELECT id FROM erasure_requests
            WHERE state = 'pending' AND (claimed_at IS NULL OR claimed_at < ${now - CLAIM_MS})
            ORDER BY (kind = 'preview') DESC, created_at DESC, id LIMIT 20`,
        IdRow,
      );
      return rows.map(({ id }) => id);
    },

    /** Takes the request, or returns false: another run has it, or it is finished or cancelled. */
    async claim(id: string, now: number): Promise<boolean> {
      const changed = await db.run(
        sql`UPDATE erasure_requests SET claimed_at = ${now}, attempts = attempts + 1
            WHERE id = ${id} AND state = 'pending'
              AND (claimed_at IS NULL OR claimed_at < ${now - CLAIM_MS})`,
      );
      return changed === 1;
    },

    /** The request as typed data. Throws a `RowShapeError` for a row this version does not know. */
    read: (id: string): Promise<ErasureRequestRow | null> =>
      db.first(
        sql`SELECT id, kind, person_id AS personId, mode, allow_no_admin AS allowNoAdmin,
                   allow_empty_ledger AS allowEmptyLedger, expected_missing AS expectedMissing,
                   expected_count AS expectedCount, attempts, started_at AS startedAt,
                   progress_at AS progressAt
            FROM erasure_requests WHERE id = ${id}`,
        ErasureRequestRowSchema,
      ),

    done: (id: string, claimedAt: number, outcome: Outcome, now: number) =>
      finish(id, claimedAt, 'done', outcome, now),
    refuse: (id: string, claimedAt: number, outcome: Outcome, now: number) =>
      finish(id, claimedAt, 'refused', outcome, now),

    /** Hands an unfinished request to the next run. */
    release: (id: string, claimedAt: number) =>
      db.run(
        sql`UPDATE erasure_requests SET claimed_at = NULL, attempts = 0
            WHERE id = ${id} AND state = 'pending' AND claimed_at = ${claimedAt}`,
      ),

    /** Cancels every unfinished request but this one, claimed ones included. */
    cancelOthers: (id: string, now: number) =>
      db.run(
        sql`UPDATE erasure_requests SET state = 'cancelled', outcome = 'superseded',
                                        finished_at = ${now}
            WHERE state = 'pending' AND id <> ${id}`,
      ),

    recordCounts: (id: string, counts: Counts) =>
      db.run(
        sql`UPDATE erasure_requests SET ledger_entries = ${counts.entries},
              to_erase = ${counts.toErase}, missing = ${counts.missing},
              unknown = ${counts.unknown}, weaker = ${counts.weaker},
              no_admin_left = ${counts.noAdminLeft ? 1 : 0}
            WHERE id = ${id}`,
      ),

    /** Whether this claim still holds: a preview may have cancelled the request meanwhile. */
    async holds(id: string, claimedAt: number): Promise<boolean> {
      const row = await db.first(
        sql`SELECT count(*) AS count FROM erasure_requests
            WHERE id = ${id} AND state = 'pending' AND claimed_at = ${claimedAt}`,
        CountRow,
      );
      return row?.count === 1;
    },

    /** The reconciliation passed its checks. False: it was cancelled or expired meanwhile. */
    async start(id: string, claimedAt: number): Promise<boolean> {
      const changed = await db.run(
        sql`UPDATE erasure_requests SET started_at = ${claimedAt}, progress_at = ${claimedAt}
            WHERE id = ${id} AND state = 'pending' AND claimed_at = ${claimedAt}`,
      );
      return changed === 1;
    },

    /**
     * Begins one person's erasure by taking one of the day's places, in one statement, so neither
     * overlapping runs nor a failing ledger can pass the limit. An erasure that turned out to be
     * impossible gives its place back.
     */
    async takePlace(id: string, claimedAt: number, perDay: number): Promise<boolean> {
      const changed = await db.run(
        sql`UPDATE erasure_requests SET started_at = ${claimedAt}, progress_at = ${claimedAt}
            WHERE id = ${id} AND state = 'pending' AND claimed_at = ${claimedAt}
              AND (SELECT count(*) FROM erasure_requests
                   WHERE kind = 'erase' AND started_at > ${claimedAt - DAY_MS}
                     AND (outcome IS NULL OR outcome NOT IN
                          ('unknown_person', 'erased_otherwise', 'no_admin_left'))) < ${perDay}`,
      );
      return changed === 1;
    },

    addErased: (id: string, now: number) =>
      db.run(
        sql`UPDATE erasure_requests SET erased = erased + 1, progress_at = ${now}
            WHERE id = ${id}`,
      ),
  };
}

export type ErasureRequestRepository = ReturnType<typeof createErasureRequestRepository>;
