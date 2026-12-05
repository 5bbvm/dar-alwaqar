// The audit erasure fixture (D-089): the log holds IDs only (D-070), so it plants entries that name
// the person as subject and as actor and expects them to survive the erasure untouched. There are no
// values to remove: the scan proves that no name or code ever reached the table.
import { startTrace } from '@dar-alwaqar/shared';
import type { ErasureFixture } from '../../testing/erasure-fixture.ts';
import { auditEntry } from './service.ts';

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
    ]);
    // Nothing to remove: the entries are references and stay (D-070).
    return [];
  },
};
