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
const BECH32 = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const GENERATORS = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

/**
 * The Bech32 checksum (BIP 173) age keys carry, without its length limit, so a mistyped committed key
 * fails the contract check and the deploy instead of every night's backup.
 */
export function hasBech32Checksum(text: string): boolean {
  const split = text.lastIndexOf('1');
  if (split < 1) return false;
  const prefix = text.slice(0, split);
  const values = [
    ...[...prefix].map((char) => char.charCodeAt(0) >> 5),
    0,
    ...[...prefix].map((char) => char.charCodeAt(0) & 31),
  ];
  for (const char of text.slice(split + 1)) {
    const value = BECH32.indexOf(char);
    if (value < 0) return false;
    values.push(value);
  }
  let check = 1;
  for (const value of values) {
    const top = check >>> 25;
    check = ((check & 0x1ffffff) << 5) ^ value;
    for (const [bit, generator] of GENERATORS.entries()) {
      if ((top >>> bit) & 1) check ^= generator;
    }
  }
  return check === 1;
}

/** A well-formed age public key with a valid checksum. */
export function isAgeRecipient(text: string): boolean {
  return RECIPIENT.test(text) && hasBech32Checksum(text);
}

const jobsVarsSchema = z.object({
  ENVIRONMENT: z.enum(ENVIRONMENTS),
  SERVICE_MODE: z.enum(SERVICE_MODES),
  BACKUP_RECIPIENT: z
    .string()
    .refine((value) => value === RECIPIENT_UNSET || isAgeRecipient(value)),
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
