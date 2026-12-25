// The comparison every five minutes (T0.8d, D-107): the ledger's dispatcher and its alarm.
//
// Open: missing tombstones are written. Someone the ledger says was erased but who is active is only
// reported: nothing is erased on the ledger's word while the app is in use, because a wrong bucket or
// a forged key would then delete people. The runbook closes the service and reconciles.
//
// Every admin is told on the first difference, at most once a day (D-109, maintainer's answer 11): a
// reconciliation forgotten after a restore no longer waits in a log line (D-107 residual).
//
// Closed: nothing is written. Otherwise an empty or wrong bucket would fill up with the restored
// copy's tombstones, and the preview could no longer show that the ledger was lost.
import type { AppDeps } from '../../../platform/http/types.ts';
import type { ScheduledJob } from '../../../platform/jobs/job.ts';
import { EVERY_FIVE_MINUTES } from '../../../platform/jobs/schedules.ts';
import type { ObjectStore } from '../../../platform/storage/object-store.ts';
import { systemNotice } from '../../audit/index.ts';
import { compareLedger, writeToLedger } from './ledger.ts';

export function createLedgerJob(
  deps: Pick<AppDeps, 'db' | 'config'>,
  store: ObjectStore,
): ScheduledJob {
  const closed = deps.config.serviceMode === 'closed';
  return {
    name: 'erasure.ledger',
    schedule: EVERY_FIVE_MINUTES,
    runsWhenClosed: true,
    async run(scope, now) {
      const { logger } = scope;
      const { revived, missing, unknown, weaker } = await compareLedger(deps, store);
      if (closed || revived.length > 0) {
        const counts = { revived: revived.length, missing: missing.length, unknown, weaker };
        // While closed, differences are expected: only the open service's line is an alarm.
        if (closed) logger.info({ event: 'erasure.ledger_compared', ...counts });
        else logger.error({ event: 'erasure.ledger_difference', ...counts });
      }
      if (!closed && revived.length > 0) {
        await deps.db.commit([
          systemNotice(scope, { action: 'service.alert', kind: 'erasure_ledger' }, now),
        ]);
      }
      if (closed || missing.length === 0) return;
      try {
        await writeToLedger(store, missing);
      } catch (error) {
        const oldest = Math.min(...missing.map(({ erasedAt }) => erasedAt));
        logger.error({
          event: 'erasure.ledger_unwritten',
          waiting: missing.length,
          oldestAgeMs: now - oldest,
        });
        throw error;
      }
      logger.info({ event: 'erasure.ledger_written', entries: missing.length });
    },
  };
}
