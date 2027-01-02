// The calendar's persistence (T2.1): `center_closures` and `class_sessions`.
import { z } from 'zod';
import type { Database } from '../../platform/db/database.ts';
import { commitGuardedByAudit } from '../../platform/db/guard.ts';
import { type SqlStatement, sql } from '../../platform/db/sql.ts';
import {
  type AddSessionRequest,
  type Closure,
  ClosureSchema,
  type CreateClosureRequest,
  type DayRange,
  type SessionKey,
  type SessionRow,
} from './model.ts';

export type BatchStatement = SqlStatement;

const SessionRowSchema = z.object({
  id: z.string(),
  heldOn: z.string(),
  startsMinute: z.number().int(),
  endsMinute: z.number().int(),
  kind: z.enum(['scheduled', 'extra']),
  status: z.enum(['open', 'submitted', 'cancelled']),
  submittedAt: z.number().int().nullable(),
});
const SessionKeyRow = z.object({
  id: z.string(),
  sectionId: z.string(),
  heldOn: z.string(),
  startsMinute: z.number().int(),
});
/** A row, and when its attendance was submitted. */
export type StoredSession = z.infer<typeof SessionRowSchema>;

const CLOSURE = sql`SELECT id AS closureId, starts_on AS startsOn, ends_on AS endsOn, label
  FROM center_closures`;
const SESSION = sql`SELECT id, held_on AS heldOn, starts_minute AS startsMinute,
  ends_minute AS endsMinute, kind, status, submitted_at AS submittedAt FROM class_sessions`;

export function createCalendarRepository(db: Database) {
  return {
    all: (conditions: readonly SqlStatement[]): SqlStatement =>
      conditions.reduce((left, right) => sql`${left} AND ${right}`),

    /** `id` while the condition holds, else NULL: the audit entry's guard (D-120). */
    subjectWhile: (id: string, onlyIf: SqlStatement): SqlStatement =>
      sql`(SELECT ${id} WHERE ${onlyIf})`,

    async holds(condition: SqlStatement): Promise<boolean> {
      const row = await db.first(
        sql`SELECT ${condition} AS present`,
        z.object({ present: z.number() }),
      );
      return row?.present === 1;
    },

    closures: (): Promise<Closure[]> =>
      db.all(sql`${CLOSURE} ORDER BY starts_on DESC`, ClosureSchema),

    findClosure: (id: string): Promise<Closure | null> =>
      db.first(sql`${CLOSURE} WHERE id = ${id}`, ClosureSchema),

    /** The closures with a day in this range. */
    closuresIn: (from: string, to: string): Promise<Closure[]> =>
      db.all(sql`${CLOSURE} WHERE starts_on <= ${to} AND ends_on >= ${from}`, ClosureSchema),

    unknownClosure: (id: string): SqlStatement =>
      sql`NOT EXISTS (SELECT 1 FROM center_closures WHERE id = ${id})`,

    closureExists: (id: string): SqlStatement =>
      sql`EXISTS (SELECT 1 FROM center_closures WHERE id = ${id})`,

    /** No closure has a day in this range. */
    openFrom: ({ startsOn, endsOn }: DayRange): SqlStatement =>
      sql`NOT EXISTS (SELECT 1 FROM center_closures
                      WHERE starts_on <= ${endsOn} AND ends_on >= ${startsOn})`,

    /** No session in this range has its attendance. */
    nothingSubmitted: ({ startsOn, endsOn }: DayRange): SqlStatement =>
      sql`NOT EXISTS (SELECT 1 FROM class_sessions
                      WHERE status = 'submitted' AND held_on BETWEEN ${startsOn} AND ${endsOn})`,

    async firstSubmitted({ startsOn, endsOn }: DayRange): Promise<string | null> {
      const row = await db.first(
        sql`SELECT min(held_on) AS day FROM class_sessions
            WHERE status = 'submitted' AND held_on BETWEEN ${startsOn} AND ${endsOn}`,
        z.object({ day: z.string().nullable() }),
      );
      return row?.day ?? null;
    },

    addClosure: (
      { closureId, startsOn, endsOn, label }: CreateClosureRequest,
      now: number,
    ): SqlStatement =>
      sql`INSERT INTO center_closures (id, starts_on, ends_on, label, created_at)
          VALUES (${closureId}, ${startsOn}, ${endsOn}, ${label}, ${now})`,

    removeClosure: (id: string): SqlStatement => sql`DELETE FROM center_closures WHERE id = ${id}`,

    sessionsOf: (sectionId: string, from: string, to: string): Promise<StoredSession[]> =>
      db.all(
        sql`${SESSION} WHERE section_id = ${sectionId} AND held_on BETWEEN ${from} AND ${to}`,
        SessionRowSchema,
      ),

    /** Every section's rows from a day to another (T1.5). */
    sessionsBetween: (
      from: string,
      to: string,
    ): Promise<(StoredSession & { readonly sectionId: string })[]> =>
      db.all(
        sql`SELECT section_id AS sectionId, id, held_on AS heldOn, starts_minute AS startsMinute,
              ends_minute AS endsMinute, kind, status, submitted_at AS submittedAt
            FROM class_sessions WHERE held_on BETWEEN ${from} AND ${to}`,
        SessionRowSchema.extend({ sectionId: z.string() }),
      ),

    /** Every row from this day on. */
    sessionsFrom: (sectionId: string, from: string): Promise<SessionRow[]> =>
      db.all(
        sql`${SESSION} WHERE section_id = ${sectionId} AND held_on >= ${from} ORDER BY held_on`,
        SessionRowSchema,
      ),

    unknownSession: (id: string): SqlStatement =>
      sql`NOT EXISTS (SELECT 1 FROM class_sessions WHERE id = ${id})`,

    /** Nothing is stored about the session, or only that it is open. */
    stillOpen: ({ sectionId, heldOn, startsMinute }: SessionKey): SqlStatement =>
      sql`NOT EXISTS (SELECT 1 FROM class_sessions
                      WHERE section_id = ${sectionId} AND held_on = ${heldOn}
                        AND starts_minute = ${startsMinute} AND status <> 'open')`,

    /** Nothing is stored about the session. */
    unstored: ({ sectionId, heldOn, startsMinute }: SessionKey): SqlStatement =>
      sql`NOT EXISTS (SELECT 1 FROM class_sessions
                      WHERE section_id = ${sectionId} AND held_on = ${heldOn}
                        AND starts_minute = ${startsMinute})`,

    keysOf: (ids: readonly string[]) =>
      db.all(
        sql`SELECT id, section_id AS sectionId, held_on AS heldOn, starts_minute AS startsMinute
            FROM class_sessions WHERE id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`,
        SessionKeyRow,
      ),

    /** Removes what a new schedule made meaningless. Never attendance. */
    forget: (ids: readonly string[]): SqlStatement =>
      sql`DELETE FROM class_sessions
          WHERE id IN (SELECT value FROM json_each(${JSON.stringify(ids)})) AND status <> 'submitted'`,

    /** Removes what was planned for an archived section. Never attendance. */
    forgetFrom: (sectionId: string, day: string): SqlStatement =>
      sql`DELETE FROM class_sessions
          WHERE section_id = ${sectionId} AND held_on >= ${day} AND status <> 'submitted'`,

    addSession: (
      { sessionId, sectionId, heldOn, startsMinute, endsMinute }: AddSessionRequest,
      now: number,
    ): SqlStatement =>
      sql`INSERT INTO class_sessions (id, section_id, held_on, starts_minute, ends_minute, kind, status,
            submitted_at, version, created_at)
          VALUES (${sessionId}, ${sectionId}, ${heldOn}, ${startsMinute}, ${endsMinute}, 'extra', 'open',
            NULL, 1, ${now})`,

    cancelSession: (
      id: string,
      { sectionId, heldOn, startsMinute }: SessionKey,
      endsMinute: number,
      now: number,
    ): SqlStatement =>
      sql`INSERT INTO class_sessions (id, section_id, held_on, starts_minute, ends_minute, kind, status,
            submitted_at, version, created_at)
          VALUES (${id}, ${sectionId}, ${heldOn}, ${startsMinute}, ${endsMinute}, 'scheduled',
            'cancelled', NULL, 1, ${now})
          ON CONFLICT (section_id, held_on, starts_minute)
            DO UPDATE SET status = 'cancelled', version = version + 1`,

    /**
     * The session has its attendance from now on. A row that was open keeps its ID and takes the hours the
     * session has now: the schedule may have changed its end since.
     */
    submitSession: (
      id: string,
      { sectionId, heldOn, startsMinute }: SessionKey,
      endsMinute: number,
      now: number,
    ): SqlStatement =>
      sql`INSERT INTO class_sessions (id, section_id, held_on, starts_minute, ends_minute, kind, status,
            submitted_at, version, created_at)
          VALUES (${id}, ${sectionId}, ${heldOn}, ${startsMinute}, ${endsMinute}, 'scheduled',
            'submitted', ${now}, 1, ${now})
          ON CONFLICT (section_id, held_on, starts_minute)
            DO UPDATE SET status = 'submitted', submitted_at = excluded.submitted_at,
              ends_minute = excluded.ends_minute, version = version + 1`,

    restoreSession: (id: string): SqlStatement =>
      sql`UPDATE class_sessions SET status = 'open', version = version + 1 WHERE id = ${id}`,

    /** False when the guard did not hold, and then nothing was written. */
    commit: (statements: readonly SqlStatement[]): Promise<boolean> =>
      commitGuardedByAudit(db, statements),
  };
}

export type CalendarRepository = ReturnType<typeof createCalendarRepository>;
