// The notices' persistence (T3.1): `notifications`. Who is told is read inside the statement that writes.
import { z } from 'zod';
import type { Database } from '../../platform/db/database.ts';
import { type SqlStatement, sql } from '../../platform/db/sql.ts';
import { type Cursor, NOTICE_KINDS, type NoticeKind } from './model.ts';

export type BatchStatement = SqlStatement;

const NoticeRow = z.object({
  id: z.string(),
  kind: z.enum(NOTICE_KINDS),
  studentId: z.string(),
  sessionId: z.string(),
  deliverAt: z.number().int(),
  seenAt: z.number().int().nullable(),
});
export type StoredNotice = z.infer<typeof NoticeRow>;

/** What is new about one student. */
export interface News {
  readonly studentId: string;
  readonly kind: NoticeKind;
}

export function createNotificationsRepository(db: Database) {
  /** What this person may see now. `links`: (student, guardian) of every current link. */
  const visible = (personId: string, links: SqlStatement, now: number): SqlStatement =>
    sql`person_id = ${personId} AND deliver_at <= ${now}
        AND kind IN (SELECT value FROM json_each(${JSON.stringify(NOTICE_KINDS)}))
        AND (student_id, person_id) IN (${links})`;

  return {
    /**
     * One notice for each of these students and each current parent. `links` gives (student, guardian), `parents`
     * the people who can read an inbox. Nobody gets a second one of a kind while the first is waiting.
     */
    announce: (
      sessionId: string,
      news: readonly News[],
      { links, parents }: { readonly links: SqlStatement; readonly parents: SqlStatement },
      now: number,
      deliverAt: number,
    ): SqlStatement =>
      sql`WITH news AS (
            SELECT value ->> 'studentId' AS student_id, value ->> 'kind' AS kind
            FROM json_each(${JSON.stringify(news)})
          ),
          links (student_id, guardian_id) AS (${links})
          INSERT INTO notifications
            (id, person_id, kind, student_id, session_id, revision, created_at, deliver_at, seen_at)
          SELECT lower(hex(randomblob(16))), links.guardian_id, news.kind, news.student_id, ${sessionId},
            1 + coalesce((
              SELECT max(before.revision) FROM notifications AS before
              WHERE before.session_id = ${sessionId} AND before.student_id = news.student_id
                AND before.person_id = links.guardian_id AND before.kind = news.kind
            ), 0),
            ${now}, ${deliverAt}, NULL
          FROM news JOIN links ON links.student_id = news.student_id
          WHERE links.guardian_id IN (${parents})
            AND NOT EXISTS (
              SELECT 1 FROM notifications AS waiting
              WHERE waiting.session_id = ${sessionId} AND waiting.student_id = news.student_id
                AND waiting.person_id = links.guardian_id AND waiting.kind = news.kind
                AND waiting.deliver_at > ${now}
            )`,

    /** (person, when it is due) of what was just announced about a session, without the students who were present. */
    justTold: (sessionId: string, now: number): SqlStatement =>
      sql`SELECT person_id, deliver_at FROM notifications
          WHERE session_id = ${sessionId} AND created_at = ${now} AND kind <> 'present'`,

    /** Waiting or not. */
    withdraw: (sessionId: string, { studentId, kind }: News): SqlStatement =>
      sql`DELETE FROM notifications
          WHERE session_id = ${sessionId} AND student_id = ${studentId} AND kind = ${kind}`,

    page: (
      personId: string,
      links: SqlStatement,
      before: Cursor | null,
      now: number,
      limit: number,
    ): Promise<StoredNotice[]> =>
      db.all(
        sql`SELECT id, kind, student_id AS studentId, session_id AS sessionId,
              deliver_at AS deliverAt, seen_at AS seenAt
            FROM notifications
            WHERE ${visible(personId, links, now)}
              ${before === null ? sql`` : sql`AND (deliver_at, id) < (${before.deliverAt}, ${before.id})`}
            ORDER BY deliver_at DESC, id DESC LIMIT ${limit}`,
        NoticeRow,
      ),

    async hasUnseen(personId: string, links: SqlStatement, now: number): Promise<boolean> {
      const row = await db.first(
        sql`SELECT EXISTS (
              SELECT 1 FROM notifications WHERE ${visible(personId, links, now)} AND seen_at IS NULL
            ) AS unseen`,
        z.object({ unseen: z.number() }),
      );
      return row?.unseen === 1;
    },

    /** Only this person's own, only what was due, and only once. */
    markSeen: (personId: string, ids: readonly string[], now: number): SqlStatement =>
      sql`UPDATE notifications SET seen_at = ${now}
          WHERE id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))
            AND person_id = ${personId} AND deliver_at <= ${now} AND seen_at IS NULL`,

    /** Both ways: as the parent, and as the child. */
    deleteOf: (personId: string): SqlStatement[] => [
      sql`DELETE FROM notifications WHERE person_id = ${personId}`,
      sql`DELETE FROM notifications WHERE student_id = ${personId}`,
    ],

    deleteBefore: (time: number, limit: number): SqlStatement =>
      sql`DELETE FROM notifications WHERE id IN (
            SELECT id FROM notifications WHERE created_at < ${time} ORDER BY created_at LIMIT ${limit}
          )`,

    commit: (statements: readonly SqlStatement[]): Promise<readonly number[]> =>
      db.commit(statements),
  };
}
