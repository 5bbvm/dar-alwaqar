// Persistence for `center_settings` (T1.1): at most one row, `id` 1.
import type { Database } from '../../platform/db/database.ts';
import { isGuardAbort } from '../../platform/db/guard.ts';
import { type SqlStatement, sql } from '../../platform/db/sql.ts';
import { type CenterSettings, CenterSettingsSchema, type SettingsUpdate } from './model.ts';

const NEVER_SAVED: CenterSettings = { contactPhone: null, groupLink: null, version: 0 };

export function createSettingsRepository(db: Database) {
  return {
    read: async (): Promise<CenterSettings> =>
      (await db.first(
        sql`SELECT contact_phone AS contactPhone, group_link AS groupLink, version
            FROM center_settings WHERE id = 1`,
        CenterSettingsSchema,
      )) ?? NEVER_SAVED,

    /**
     * `subjectId` while the stored version is still `version` and `onlyIf` holds, else NULL: as the
     * audit entry's subject, the NULL aborts the batch, and nothing is written.
     */
    subjectAtVersion: (subjectId: string, version: number, onlyIf: SqlStatement): SqlStatement =>
      sql`(SELECT ${subjectId}
           WHERE COALESCE((SELECT version FROM center_settings WHERE id = 1), 0) = ${version}
             AND ${onlyIf})`,

    save: (update: SettingsUpdate, now: number): SqlStatement =>
      sql`INSERT INTO center_settings (id, contact_phone, group_link, version, updated_at)
          VALUES (1, ${update.contactPhone}, ${update.groupLink}, ${update.version + 1}, ${now})
          ON CONFLICT (id) DO UPDATE SET contact_phone = excluded.contact_phone,
            group_link = excluded.group_link, version = excluded.version,
            updated_at = excluded.updated_at`,

    /** Runs the batch; false when its guard no longer held and nothing was written. */
    async commit(statements: readonly SqlStatement[]): Promise<boolean> {
      try {
        await db.commit(statements);
        return true;
      } catch (error) {
        if (isGuardAbort(error, 'audit_log.subject_id')) return false;
        throw error;
      }
    },
  };
}
