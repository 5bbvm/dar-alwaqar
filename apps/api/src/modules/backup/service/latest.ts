// The newest backup, and the daily check that there is one (T0.8c, D-108). The jobs Worker cannot report
// its own absence: a run killed for memory or CPU logs nothing. The API Worker therefore looks itself.
import type { ScheduledJob } from '../../../platform/jobs/job.ts';
import { DAILY } from '../../../platform/jobs/schedules.ts';
import type { ObjectReader } from '../../../platform/storage/object-store.ts';
import { BACKUP_PREFIX, backupTime } from '../model/format.ts';

/** One missed night is seen the next day; the daily check runs half an hour after the export. */
export const STALE_AFTER_MS = 36 * 60 * 60 * 1000;

export interface LatestBackup {
  readonly key: string;
  readonly takenAt: number;
  readonly sizeBytes: number;
}

export async function findLatest(backups: ObjectReader): Promise<LatestBackup | null> {
  let latest: LatestBackup | null = null;
  for (const { key, size } of await backups.list(BACKUP_PREFIX)) {
    const takenAt = backupTime(key);
    // Not a name the export writes: never offered for download.
    if (takenAt === null) continue;
    if (latest === null || key > latest.key) latest = { key, takenAt, sizeBytes: size };
  }
  return latest;
}

export const isStale = (latest: LatestBackup | null, now: number): boolean =>
  latest === null || now - latest.takenAt > STALE_AFTER_MS;

export function createFreshnessJob(backups: ObjectReader): ScheduledJob {
  return {
    name: 'backup.freshness',
    schedule: DAILY,
    // While closed no backup is made, on purpose.
    runsWhenClosed: false,
    async run({ logger }, now) {
      const latest = await findLatest(backups);
      if (!isStale(latest, now)) return;
      logger.error({ event: 'backup.stale', ageMs: latest === null ? null : now - latest.takenAt });
    },
  };
}
