// The newest backup, and the daily check that there is one (T0.8c, D-108). The jobs Worker cannot report
// its own absence: a run killed for memory or CPU logs nothing. The API Worker therefore looks itself, and
// every admin is told on the first day without one (D-109, maintainer's answer 11).
import type { AppDeps } from '../../../platform/http/types.ts';
import type { ScheduledJob } from '../../../platform/jobs/job.ts';
import { DAILY } from '../../../platform/jobs/schedules.ts';
import { archiveSize } from '../../../platform/storage/archive.ts';
import type { ObjectReader } from '../../../platform/storage/object-store.ts';
import { systemNotice } from '../../audit/index.ts';
import { BACKUP_PREFIX, BACKUP_PREFIX_V1, parseBackupKey } from '../model/format.ts';

/** One missed night is seen the next day; the daily check runs half an hour after the export. */
export const STALE_AFTER_MS = 36 * 60 * 60 * 1000;

export interface LatestBackup {
  readonly key: string;
  readonly takenAt: number;
  /** What a download saves: its name and its size. */
  readonly fileName: string;
  readonly sizeBytes: number;
}

/**
 * The newest backup of either format. Only a manifest makes a folder of parts a backup, so an unfinished
 * run is never offered, and neither is a name the export does not write.
 */
export async function findLatest(backups: ObjectReader): Promise<LatestBackup | null> {
  const objects = [
    ...(await backups.list(BACKUP_PREFIX_V1)),
    ...(await backups.list(BACKUP_PREFIX)),
  ];
  let latest: (Omit<LatestBackup, 'sizeBytes'> & { folder: string | null; size: number }) | null =
    null;
  for (const { key, size } of objects) {
    const backup = parseBackupKey(key);
    if (backup === null) continue;
    if (latest === null || backup.takenAt >= latest.takenAt) latest = { key, size, ...backup };
  }
  if (latest === null) return null;
  const { key, takenAt, fileName, folder, size } = latest;
  const sizeBytes =
    folder === null
      ? size
      : archiveSize(objects.filter((object) => object.key.startsWith(folder)).map((o) => o.size));
  return { key, takenAt, fileName, sizeBytes };
}

export const isStale = (latest: LatestBackup | null, now: number): boolean =>
  latest === null || now - latest.takenAt > STALE_AFTER_MS;

export function createFreshnessJob(deps: Pick<AppDeps, 'db' | 'backups'>): ScheduledJob {
  return {
    name: 'backup.freshness',
    schedule: DAILY,
    // While closed no backup is made, on purpose.
    runsWhenClosed: false,
    async run(scope, now) {
      const latest = await findLatest(deps.backups);
      if (!isStale(latest, now)) return;
      scope.logger.error({
        event: 'backup.stale',
        ageMs: latest === null ? null : now - latest.takenAt,
      });
      await deps.db.commit([
        systemNotice(scope, { action: 'service.alert', kind: 'backup_missing' }, now),
      ]);
    },
  };
}
