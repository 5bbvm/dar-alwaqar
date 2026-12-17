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

    /** Finished rows go after a day, and unstarted ones expire: an old request never acts. */
    async tidy(now: number): Promise<void> {
      await db.commit([
        sql`DELETE FROM erasure_requests WHERE finished_at < ${now - DAY_MS}`,
        sql`UPDATE erasure_requests SET state = 'refused', outcome = 'expired', finished_at = ${now}
            WHERE state = 'pending' AND started_at IS NULL AND claimed_at IS NULL
              AND expires_at <= ${now}`,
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
                   allow_empty_ledger AS allowEmptyLedger, allow_missing AS allowMissing,
                   expected_count AS expectedCount, attempts, started_at AS startedAt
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
              unknown = ${counts.unknown}, no_admin_left = ${counts.noAdminLeft ? 1 : 0}
            WHERE id = ${id}`,
      ),

    /** The reconciliation passed its checks: from now on it only continues. */
    start: (id: string, now: number) =>
      db.run(
        sql`UPDATE erasure_requests SET started_at = ${now} WHERE id = ${id} AND started_at IS NULL`,
      ),

    addErased: (id: string, count: number) =>
      db.run(sql`UPDATE erasure_requests SET erased = erased + ${count} WHERE id = ${id}`),

    /** The people erased by request in the last 24 hours, a run killed after its erasure included. */
    async erasedSince(since: number): Promise<number> {
      const row = await db.first(
        sql`SELECT count(*) AS count FROM erasure_requests
            WHERE kind = 'erase' AND outcome IN ('erased', 'already_erased') AND finished_at > ${since}`,
        CountRow,
      );
      return row?.count ?? 0;
    },
  };
}

export type ErasureRequestRepository = ReturnType<typeof createErasureRequestRepository>;
