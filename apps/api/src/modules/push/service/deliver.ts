// Sending what is due (T3.2, D-116, D-143). Two callers: a request, after its answer, and the job of every five
// minutes. Both take phones by a claim, so that two runs at once never send the same push. At least once: if a run
// dies after a send, the next one sends again, and the phone shows it in place of the first.
import { randomId } from '../../../platform/crypto/tokens.ts';
import type { AppDeps, RequestScope } from '../../../platform/http/types.ts';
import type { PushOutcome } from '../../../platform/push/transport.ts';
import { EXPIRES_AFTER_MS, pauseAfter } from '../model.ts';
import { type BatchStatement, type ClaimedPhone, createPushRepository } from '../repository.ts';

/** Twice the six connections a Worker may have open. Each send gives up after ten seconds, waiting included. */
export const PHONES_PER_CLAIM = 12;
/** Longer than a claim can take, so nobody takes over what is still being sent. */
export const LEASE_MS = 60_000;
/** Work after an answer ends at 30 seconds: the last claim starts early enough to finish. */
export const LAST_CLAIM_AFTER_MS = 5_000;
/** The job shares its CPU time with the others. */
export const PHONES_PER_JOB = 60;

type Deps = Pick<AppDeps, 'db' | 'push' | 'errors'>;

export async function deliverDue(
  deps: Deps,
  scope: Pick<RequestScope, 'logger'>,
  { phones = PHONES_PER_JOB, clock = Date.now }: { phones?: number; clock?: () => number } = {},
): Promise<void> {
  const repo = createPushRepository(deps.db);
  const { keyId } = await deps.push.identity();
  const started = clock();
  const counts = { sent: 0, gone: 0, failed: 0 };
  const refused = new Set<number>();

  const settle = (
    phone: ClaimedPhone,
    claim: string,
    outcome: PushOutcome,
    now: number,
  ): BatchStatement[] => {
    counts[outcome.kind] += 1;
    if (outcome.kind === 'sent') return repo.sent(phone.id, claim, now);
    if (outcome.kind === 'gone') return [repo.gone(phone.id)];
    const { status, retryAfterMs } = outcome;
    // Our own fault, such as a wrong key: every phone of that service fails the same way.
    if (status !== null && status >= 400 && status < 500 && status !== 429) refused.add(status);
    const failures = phone.failures + 1;
    return repo.failed(phone.id, claim, failures, now + pauseAfter(failures, retryAfterMs));
  };

  let taken = 0;
  while (taken < phones && clock() - started < LAST_CLAIM_AFTER_MS) {
    const now = clock();
    const claim = randomId();
    const limit = Math.min(PHONES_PER_CLAIM, phones - taken);
    const since = now - EXPIRES_AFTER_MS;
    await repo.commit([repo.claim({ claim, until: now + LEASE_MS }, keyId, { now, since }, limit)]);
    const due = await repo.claimed(claim);
    if (due.length === 0) break;
    taken += due.length;
    const settled = await Promise.all(
      due.map(async (phone) => {
        const outcome = await deps.push.send(phone.endpoint, now);
        return settle(phone, claim, outcome, clock());
      }),
    );
    await repo.commit(settled.flat());
  }
  if (taken > 0) scope.logger.info({ event: 'push.delivered', ...counts });
  if (refused.size > 0) {
    deps.errors.count('job', 'job_failed');
    scope.logger.error({ event: 'push.refused', statuses: [...refused].sort() });
  }
}
