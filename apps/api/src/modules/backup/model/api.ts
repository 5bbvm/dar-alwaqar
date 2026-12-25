// The download's wire schemas (T0.8c, D-108).
import { z } from '@hono/zod-openapi';

/** A backup's key, as the screen shows it back; the prefix and the pattern are the format's. */
const KeySchema = z
  .string()
  .regex(/^exports\/v1\/\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z-[0-9a-f]{8}\.age$/);

export const LatestBackupSchema = z
  .object({
    latest: z
      .object({
        key: KeySchema,
        takenAt: z.number().int().positive(),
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
