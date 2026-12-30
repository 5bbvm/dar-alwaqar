// A manifest read back for the download (T2.0, D-130). Only what the download needs is looked at: the
// operator's importer checks the rest. Apart from `format.ts`, which the jobs Worker loads without zod.
import { z } from '@hono/zod-openapi';
import { BACKUP_FORMAT, partName } from './format.ts';

export const ManifestPartsSchema = z
  .object({
    format: z.literal(BACKUP_FORMAT),
    parts: z.array(z.object({ name: z.string(), bytes: z.number().int().positive() })).max(9_999),
  })
  .refine(({ parts }) => parts.every(({ name }, index) => name === partName(index + 1)));
