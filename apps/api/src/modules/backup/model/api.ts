// The download's wire schemas (T0.8c, D-108).
import { z } from '@hono/zod-openapi';
import { BACKUP_KEY } from './format.ts';

/** A backup's key, as the screen shows it back; the prefix and the pattern are the format's. */
const KeySchema = z.string().regex(BACKUP_KEY);

export const LatestBackupSchema = z
  .object({
    latest: z
      .object({
        key: KeySchema,
        takenAt: z.number().int().positive(),
        /** What the download is saved as. */
        fileName: z.string(),
        sizeBytes: z.number().int().min(0),
      })
      .nullable(),
    /** The newest backup is missing or older than a day and a half: the nightly run failed. */
    stale: z.boolean(),
  })
  .openapi('LatestBackup');

export const BackupDownloadRequestSchema = z
  .object({ key: KeySchema })
  .openapi('BackupDownloadRequest');
