// The nightly backup (T0.8c, D-108; D-028, D-041). One transaction reads every included table, the
// rows are encrypted to the environment's public key, and the object is written once. Only ciphertext
// leaves this function.
import { sha256HexOf } from '../../../platform/crypto/digest.ts';
import { randomId } from '../../../platform/crypto/tokens.ts';
import type { AppDeps } from '../../../platform/http/types.ts';
import type { ScheduledJob } from '../../../platform/jobs/job.ts';
import { NIGHTLY_EXPORT } from '../../../platform/jobs/schedules.ts';
import type { ObjectStore } from '../../../platform/storage/object-store.ts';
import { backupKey, encodeBackup, INCLUDED_TABLES, unclassifiedTables } from '../model/format.ts';
import { readSnapshot } from '../repository.ts';

/** Before encryption. An isolate has 128 MB, and reading, encoding and encrypting each need a copy. */
export const MAX_PLAINTEXT_BYTES = 10_000_000;

export class BackupTooLargeError extends Error {
  override readonly name = 'BackupTooLargeError';
}
export class BackupKeyUnsetError extends Error {
  override readonly name = 'BackupKeyUnsetError';
}

export interface ExportDeps {
  readonly db: AppDeps['db'];
  readonly store: ObjectStore;
  readonly environment: string;
  /** Null while the environment has no backup key. */
  readonly encrypt: ((plaintext: Uint8Array) => Promise<Uint8Array>) | null;
  /** Tests only. */
  readonly maxPlaintextBytes?: number;
}

export function createExportJob(deps: ExportDeps): ScheduledJob {
  const maxBytes = deps.maxPlaintextBytes ?? MAX_PLAINTEXT_BYTES;
  return {
    name: 'backup.export',
    schedule: NIGHTLY_EXPORT,
    // After a restore the database holds erased people again: a backup would keep them for 40 days.
    runsWhenClosed: false,
    async run({ logger }, now) {
      if (deps.encrypt === null) throw new BackupKeyUnsetError('No backup key is configured.');
      const snapshot = await readSnapshot(deps.db);
      const backup = encodeBackup({
        environment: deps.environment,
        takenAt: now,
        migrations: snapshot.migrations,
        tables: INCLUDED_TABLES.map((table) => ({ ...table, rows: snapshot.rows[table.name] })),
      });
      const plaintext = new TextEncoder().encode(backup.text);
      if (plaintext.length > maxBytes) {
        throw new BackupTooLargeError('The backup is larger than one run may encrypt.');
      }
      const ciphertext = await deps.encrypt(plaintext);
      const sha256 = await sha256HexOf(ciphertext);
      const written = await deps.store.putIfAbsent(backupKey(now, randomId()), ciphertext, {
        sha256,
      });
      if (!written) throw new Error('The backup key already exists.');
      logger[plaintext.length > maxBytes / 2 ? 'warn' : 'info']({
        event: 'backup.written',
        rows: backup.rows,
        plaintextBytes: plaintext.length,
        maxPlaintextBytes: maxBytes,
        bytes: ciphertext.length,
        sha256,
      });
      const unclassified = unclassifiedTables(snapshot.liveTables);
      const { changedTables, unrestorableValues } = backup;
      if (unclassified.length > 0 || changedTables.length > 0 || unrestorableValues > 0) {
        // Written all the same: what it holds is better than no backup.
        logger.error({
          event: 'backup.incomplete',
          unclassifiedTables: unclassified,
          changedTables,
          unrestorableValues,
        });
      }
    },
  };
}
