// Persistence for `access_requests` (T2.0b, D-131). No claims: every change is safe to repeat, and its own
// batch checks that there is still something to take away.
import { z } from 'zod';
import type { Database } from '../../platform/db/database.ts';
import { sql } from '../../platform/db/sql.ts';
import {
  DAY_MS,
  type FinishedState,
  REQUEST_VALID_MS,
  type StoredRequest,
  StoredRequestSchema,
} from './model.ts';

const CountRow = z.object({ count: z.number() });

export function createAccessRequestRepository(db: Database) {
  return {
    /** Whether migration 0015 ran: a restored copy can be older than the table. */
    async isMigrated(): Promise<boolean> {
      const found = await db.first(
        sql`SELECT count(*) AS count FROM sqlite_master
            WHERE type = 'table' AND name = 'access_requests'`,
        CountRow,
      );
      return found?.count === 1;
    },

    async tidy(now: number): Promise<void> {
      await db.commit([
        sql`DELETE FROM access_requests WHERE finished_at < ${now - DAY_MS}`,
        sql`UPDATE access_requests SET state = 'expired', finished_at = ${now}
            WHERE state = 'pending' AND requested_at <= ${now - REQUEST_VALID_MS}`,
      ]);
    },

    pending: (): Promise<StoredRequest[]> =>
      db.all(
        sql`SELECT id, action, person_id AS personId, other_id AS otherId, role
            FROM access_requests WHERE state = 'pending' ORDER BY id`,
        StoredRequestSchema,
      ),

    finish: (id: string, state: FinishedState, now: number) =>
      db.run(
        sql`UPDATE access_requests SET state = ${state}, finished_at = ${now}
            WHERE id = ${id} AND state = 'pending'`,
      ),

    refuseAll: (state: FinishedState, now: number) =>
      db.run(
        sql`UPDATE access_requests SET state = ${state}, finished_at = ${now}
            WHERE state = 'pending'`,
      ),
  };
}
