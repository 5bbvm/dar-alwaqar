// The audit erasure fixture (D-089): the log holds IDs only (D-070), so it plants entries that name
// the person as subject and as actor and expects them to survive the erasure untouched: the scan
// proves that no name or code ever reached the table. The person's notice mark (T0.5b) is planted
// too, and must be gone.
import { startTrace } from '@dar-alwaqar/shared';
import { sql } from '../../platform/db/sql.ts';
import type { ErasureFixture } from '../../testing/erasure-fixture.ts';
import { auditEntry } from './service/notices.ts';

export const auditErasureFixture: ErasureFixture = {
  participant: 'audit',
  async plant({ db, subjectId, actorId }) {
    const scope = { trace: startTrace('maintenance', 'e'.repeat(32)) };
    const wasForced = { wasForced: false };
    await db.commit([
      auditEntry(scope, {
        action: 'account.password_changed',
        actorId: subjectId,
        subjectId,
        occurredAt: 1,
        details: wasForced,
      }),
      auditEntry(scope, {
        action: 'account.password_changed',
        actorId,
        subjectId: actorId,
        occurredAt: 2,
        details: wasForced,
      }),
      auditEntry(scope, {
        action: 'session.role_switched',
        actorId: subjectId,
        subjectId: actorId,
        occurredAt: 3,
        details: { from: 'teacher', to: 'student' },
      }),
      sql`INSERT INTO audit_notice_marks (person_id, seen_audit_id, updated_at)
          VALUES (${subjectId}, 0, 4)`,
    ]);
    // The entries are references and stay (D-070); the mark is found by the person ID itself.
    return [];
  },
};
