// The nightly backup (T0.8c, D-108; T2.0, D-130; D-028, D-041). The tables are read a page at a time and
// written as parts, each encrypted to the environment's public key, so the Worker never holds more than one.
// The parts come from separate reads: a fingerprint of the database before and after proves that nothing
// changed between them. The manifest is written last, and only then is there a backup. Only ciphertext and
// the manifest leave this function.
import { sha256HexOf } from '../../../platform/crypto/digest.ts';
import { randomId } from '../../../platform/crypto/tokens.ts';
import type { AppDeps, RequestScope } from '../../../platform/http/types.ts';
import type { ScheduledJob } from '../../../platform/jobs/job.ts';
import { NIGHTLY_EXPORT } from '../../../platform/jobs/schedules.ts';
import type { ObjectStore } from '../../../platform/storage/object-store.ts';
import {
  BACKUP_FORMAT,
  type BackupManifest,
  type BackupPart,
  backupFolder,
  encodeRow,
  INCLUDED_TABLES,
  knownColumns,
  MANIFEST,
  partName,
  unclassifiedTables,
} from '../model/format.ts';
import { readPages, readState } from '../repository.ts';

/** Before encryption: reading, encoding and encrypting each need a copy, and an isolate has 128 MB. */
export const MAX_PART_BYTES = 4_000_000;
/** One request to the database each. */
export const PAGE_ROWS = 2_000;
/** The waits before the second and the third attempt. A cron run may take 15 minutes. */
export const RETRY_DELAYS_MS = [60_000, 120_000] as const;

export class BackupKeyUnsetError extends Error {
  override readonly name = 'BackupKeyUnsetError';
}
/** Something was written to the database while it was read. */
export class BackupUnevenError extends Error {
  override readonly name = 'BackupUnevenError';
}

export interface ExportDeps {
  readonly db: Pick<AppDeps['db'], 'snapshot'>;
  readonly store: ObjectStore;
  readonly environment: string;
  /** Null while the environment has no backup key. */
  readonly encryption: {
    readonly encrypt: (plaintext: Uint8Array) => Promise<Uint8Array>;
    /** The public key's fingerprint, for the manifest. */
    readonly fingerprint: () => Promise<string>;
  } | null;
  /** Tells every admin that there is no backup of this night. */
  readonly alert: (scope: RequestScope, now: number) => Promise<void>;
  /** Tests only. */
  readonly maxPartBytes?: number;
  readonly pageRows?: number;
  readonly sleep?: (ms: number) => Promise<void>;
}

export function createExportJob(deps: ExportDeps): ScheduledJob {
  const sleep = deps.sleep ?? ((ms) => new Promise<void>((done) => setTimeout(done, ms)));
  return {
    name: 'backup.export',
    schedule: NIGHTLY_EXPORT,
    // After a restore the database holds erased people again: a backup would keep them for 40 days.
    runsWhenClosed: false,
    async run(scope, now) {
      const started = Date.now();
      try {
        for (let attempt = 1; ; attempt += 1) {
          try {
            await writeBackup(deps, scope, now + Date.now() - started);
            return;
          } catch (error) {
            const delay = RETRY_DELAYS_MS[attempt - 1];
            if (delay === undefined || error instanceof BackupKeyUnsetError) throw error;
            scope.logger.warn({
              event: 'backup.attempt_failed',
              attempt,
              errorName: error instanceof Error ? error.name : 'unknown',
            });
            await sleep(delay);
          }
        }
      } catch (error) {
        // The daily check would see it only after a day and a half.
        await deps.alert(scope, now).catch((failure: unknown) => {
          scope.logger.error({
            event: 'backup.alert_failed',
            errorName: failure instanceof Error ? failure.name : 'unknown',
          });
        });
        throw error;
      }
    },
  };
}

/** One attempt, in a folder of its own: what a failed one wrote has no manifest, so it is no backup. */
async function writeBackup(deps: ExportDeps, scope: RequestScope, takenAt: number): Promise<void> {
  if (deps.encryption === null) throw new BackupKeyUnsetError('No backup key is configured.');
  const before = await readState(deps.db);
  const folder = backupFolder(takenAt, randomId());
  const parts = createPartWriter(deps, deps.encryption.encrypt, folder);
  const tables: BackupManifest['tables'][number][] = [];
  const changedTables: string[] = [];
  let unrestorableValues = 0;
  for (const table of INCLUDED_TABLES) {
    let columns: readonly string[] | undefined;
    let rows = 0;
    for await (const page of readPages(deps.db, table.name, deps.pageRows ?? PAGE_ROWS)) {
      columns ??= Object.keys(page[0] ?? {});
      for (const row of page) {
        const { line, unrestorable } = encodeRow(columns, row);
        unrestorableValues += unrestorable;
        await parts.add(line);
      }
      rows += page.length;
    }
    columns ??= table.columns;
    if (!knownColumns(table, columns)) changedTables.push(table.name);
    tables.push({ name: table.name, columns, rows });
  }
  const written = await parts.finish();
  if ((await readState(deps.db)).fingerprint !== before.fingerprint) {
    throw new BackupUnevenError('The database changed while it was copied.');
  }
  const manifest: BackupManifest = {
    format: BACKUP_FORMAT,
    environment: deps.environment,
    recipient: await deps.encryption.fingerprint(),
    takenAt,
    migrations: before.migrations,
    tables,
    parts: written,
  };
  const bytes = new TextEncoder().encode(JSON.stringify(manifest));
  const sha256 = await sha256HexOf(bytes);
  await put(deps.store, `${folder}${MANIFEST}`, bytes, sha256);
  scope.logger.info({
    event: 'backup.written',
    rows: tables.reduce((sum, table) => sum + table.rows, 0),
    parts: written.length,
    bytes: written.reduce((sum, part) => sum + part.bytes, bytes.length),
    sha256,
  });
  const unclassified = unclassifiedTables(before.liveTables);
  if (unclassified.length > 0 || changedTables.length > 0 || unrestorableValues > 0) {
    // Written all the same: what it holds is better than no backup.
    scope.logger.error({
      event: 'backup.incomplete',
      unclassifiedTables: unclassified,
      changedTables,
      unrestorableValues,
    });
  }
}

async function put(
  store: ObjectStore,
  key: string,
  bytes: Uint8Array,
  sha256: string,
): Promise<void> {
  if (!(await store.putIfAbsent(key, bytes, { sha256 }))) {
    throw new Error('The backup key already exists.');
  }
}

/** Collects lines and writes a part when the next line would pass the limit. A longer line goes alone. */
function createPartWriter(
  deps: Pick<ExportDeps, 'store' | 'maxPartBytes'>,
  encrypt: (plaintext: Uint8Array) => Promise<Uint8Array>,
  folder: string,
) {
  const encoder = new TextEncoder();
  const buffer = new Uint8Array(deps.maxPartBytes ?? MAX_PART_BYTES);
  const parts: BackupPart[] = [];
  let used = 0;
  let rows = 0;

  async function write(plaintext: Uint8Array, count: number): Promise<void> {
    const name = partName(parts.length + 1);
    const ciphertext = await encrypt(plaintext);
    const sha256 = await sha256HexOf(ciphertext);
    await put(deps.store, `${folder}${name}`, ciphertext, sha256);
    parts.push({ name, sha256, bytes: ciphertext.length, rows: count });
  }
  async function flush(): Promise<void> {
    if (rows === 0) return;
    await write(buffer.subarray(0, used), rows);
    used = 0;
    rows = 0;
  }

  return {
    async add(line: string): Promise<void> {
      const { read, written } = encoder.encodeInto(line, buffer.subarray(used));
      if (read === line.length) {
        used += written;
        rows += 1;
        return;
      }
      if (rows === 0) return write(encoder.encode(line), 1);
      await flush();
      return this.add(line);
    },
    async finish(): Promise<readonly BackupPart[]> {
      await flush();
      return parts;
    },
  };
}
