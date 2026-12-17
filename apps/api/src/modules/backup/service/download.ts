// The weekly download (T0.8c, D-108, D-041): the encrypted file, as it lies in the bucket. The audit entry
// is committed before the first byte, so no download goes unrecorded; it means the download started.
import type { Principal } from '../../../platform/http/principal.ts';
import { AppError } from '../../../platform/http/problem.ts';
import type { AppDeps, RequestScope } from '../../../platform/http/types.ts';
import type { OpenObject } from '../../../platform/storage/object-store.ts';
import { auditEntry } from '../../audit/index.ts';
import { backupTime } from '../model/format.ts';

const SHA256 = /^[0-9a-f]{64}$/;

export interface BackupDownload {
  readonly fileName: string;
  readonly object: OpenObject;
}

export async function startDownload(
  deps: Pick<AppDeps, 'db' | 'backups'>,
  scope: RequestScope,
  caller: Principal,
  key: string,
  now: number = Date.now(),
): Promise<BackupDownload> {
  const takenAt = backupTime(key);
  const object = takenAt === null ? null : await deps.backups.open(key);
  if (takenAt === null || object === null) throw new AppError(404, 'not_found');
  const sha256 = object.metadata['sha256'];
  // Every backup the export writes carries it; another file in the bucket is not served.
  if (sha256 === undefined || !SHA256.test(sha256)) {
    await object.body.cancel();
    throw new AppError(404, 'not_found');
  }
  try {
    await deps.db.commit([
      auditEntry(scope, {
        action: 'backup.downloaded',
        actorId: caller.personId,
        subjectId: caller.personId,
        occurredAt: now,
        details: { takenAt, bytes: object.size, sha256 },
      }),
    ]);
  } catch (error) {
    await object.body.cancel();
    throw error;
  }
  return { fileName: key.slice(key.lastIndexOf('/') + 1), object };
}
