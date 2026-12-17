// The jobs Worker's configuration (T0.8c, D-108). It holds no secret: the backup key is the public half.
import { z } from 'zod';
import {
  ConfigError,
  ENVIRONMENTS,
  type Environment,
  issuesOf,
  SERVICE_MODES,
  type ServiceMode,
} from './schema.ts';

/** Until the account holder makes the key pair (docs/operations/backup-keys.md). */
export const RECIPIENT_UNSET = 'unset';
/** An age public key, post-quantum hybrid (the tool's default) or classic. The library checks it fully. */
const RECIPIENT = /^age1(?:pq1[02-9ac-hj-np-z]{1952}|[02-9ac-hj-np-z]{58})$/;

const jobsVarsSchema = z.object({
  ENVIRONMENT: z.enum(ENVIRONMENTS),
  SERVICE_MODE: z.enum(SERVICE_MODES),
  BACKUP_RECIPIENT: z
    .string()
    .refine((value) => value === RECIPIENT_UNSET || RECIPIENT.test(value)),
});

export interface JobsConfig {
  readonly environment: Environment;
  readonly serviceMode: ServiceMode;
  /** The public key the backups are encrypted to; null while it is unset. */
  readonly backupRecipient: string | null;
}

export function parseJobsConfig(env: unknown): JobsConfig {
  const result = jobsVarsSchema.safeParse(env);
  if (!result.success) throw new ConfigError(issuesOf(result.error));
  const { ENVIRONMENT, SERVICE_MODE, BACKUP_RECIPIENT } = result.data;
  return {
    environment: ENVIRONMENT,
    serviceMode: SERVICE_MODE,
    backupRecipient: BACKUP_RECIPIENT === RECIPIENT_UNSET ? null : BACKUP_RECIPIENT,
  };
}
