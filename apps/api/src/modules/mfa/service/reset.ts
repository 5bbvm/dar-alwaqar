// The peer reset (D-039.4, design R1 and §1.6): an admin who re-authenticated in the last five minutes
// resets another admin's MFA. One batch: the audit entry first, whose subject is a subselect that
// yields the target only while it is an active admin other than the caller and the caller is still an
// active admin whose session still exists, so any other target, or a caller revoked meanwhile, aborts
// the whole batch. Then every session, step, factor and code
// of the target goes, MFA enters `recovering`, and one enrolment code is issued, valid 72 hours, shown
// to the peer once for a face-to-face handover. The target's password is unchanged: the peer cannot
// sign in as them, and a password alone cannot enrol.
//
// There is no read before the batch, so the refusal is the same whatever the reason (unknown, not an
// admin, disabled, the caller themself) and a change between a read and the commit cannot slip through.
import type { Principal } from '../../../platform/http/principal.ts';
import { AppError } from '../../../platform/http/problem.ts';
import type { RequestScope } from '../../../platform/http/types.ts';
import { activeAdminPeerSubject, endAllSessionsStatement } from '../../accounts/index.ts';
import { auditEntry } from '../../audit/index.ts';
import { ENROLMENT_CODE_LIFETIME_MS } from '../model.ts';
import { newCodes } from './codes.ts';
import type { MfaContext } from './context.ts';

export interface PeerResetResult {
  /** Shown once. */
  readonly enrolmentCode: string;
  readonly expiresAt: number;
}

export async function peerReset(
  context: MfaContext,
  scope: RequestScope,
  caller: Principal,
  targetId: string,
  now: number = Date.now(),
): Promise<PeerResetResult> {
  const codes = await newCodes(context, targetId, 'enrolment', 1);
  const [row] = codes.rows;
  const [plain] = codes.plain;
  if (row === undefined || plain === undefined) throw new Error('No enrolment code was made.');
  const expiresAt = now + ENROLMENT_CODE_LIFETIME_MS;
  const statements = [
    auditEntry(
      scope,
      {
        action: 'mfa.reset_by_peer',
        actorId: caller.personId,
        subjectId: targetId,
        occurredAt: now,
        details: {},
      },
      { subject: activeAdminPeerSubject(context.deps, targetId, caller) },
    ),
    endAllSessionsStatement(context.deps, targetId),
    ...context.repo.resetToRecovery(targetId, row, now, expiresAt),
  ];
  const result = await context.repo.commit(statements, ['audit_log.subject_id']);
  if (result === 'aborted' || result === 'conflict') throw new AppError(404, 'not_found');
  scope.logger.info({
    event: 'auth.mfa_reset_by_peer',
    actorId: caller.personId,
    personId: targetId,
  });
  return { enrolmentCode: plain, expiresAt };
}
