// The weekly download (T0.8c, D-108; T2.0, D-130; D-041): the encrypted backup, as it lies in the bucket. In
// format 2 it is one archive of the manifest and its parts, streamed. The audit entry is committed before
// the first byte, so no download goes unrecorded; it means the download started.
import { sha256HexOf } from '../../../platform/crypto/digest.ts';
import type { Principal } from '../../../platform/http/principal.ts';
import { AppError } from '../../../platform/http/problem.ts';
import type { AppDeps, RequestScope } from '../../../platform/http/types.ts';
import { type ArchiveFile, archiveSize, streamArchive } from '../../../platform/storage/archive.ts';
import type { ObjectReader } from '../../../platform/storage/object-store.ts';
import { auditEntry } from '../../audit/index.ts';
import { MANIFEST, parseBackupKey } from '../model/format.ts';
import { ManifestPartsSchema } from '../model/manifest.ts';

const SHA256 = /^[0-9a-f]{64}$/;
/** About 200 bytes a part: far above any manifest the export writes. */
const MAX_MANIFEST_BYTES = 1_000_000;

export interface BackupDownload {
  readonly fileName: string;
  readonly size: number;
  readonly body: ReadableStream;
}

interface Held {
  /** The recorded hash: the file's in format 1, the manifest's in format 2. */
  readonly sha256: string;
  readonly size: number;
  readonly start: () => ReadableStream;
  readonly cancel: () => Promise<void>;
}

/** A version 1 file, or null without its hash: every backup the export wrote carries it. */
async function openFile(backups: ObjectReader, key: string): Promise<Held | null> {
  const object = await backups.open(key);
  if (object === null) return null;
  const { body, size, metadata } = object;
  const sha256 = metadata['sha256'];
  if (sha256 === undefined || !SHA256.test(sha256)) {
    await body.cancel();
    return null;
  }
  return { sha256, size, start: () => body, cancel: () => body.cancel() };
}

/** The manifest's bytes, or null when it is missing, too large, or not the one that was written. */
async function readManifest(backups: ObjectReader, key: string) {
  const object = await backups.open(key);
  if (object === null) return null;
  if (object.size > MAX_MANIFEST_BYTES) {
    await object.body.cancel();
    return null;
  }
  const bytes = new Uint8Array(await new Response(object.body).arrayBuffer());
  const sha256 = await sha256HexOf(bytes);
  if (sha256 !== object.metadata['sha256']) return null;
  try {
    const { parts } = ManifestPartsSchema.parse(JSON.parse(new TextDecoder().decode(bytes)));
    return { bytes, sha256, parts };
  } catch {
    return null;
  }
}

/** A version 2 backup, or null unless every part the manifest lists is there with its size. */
async function openFolder(
  backups: ObjectReader,
  scope: RequestScope,
  folder: string,
  takenAt: number,
): Promise<Held | null> {
  const manifest = await readManifest(backups, `${folder}${MANIFEST}`);
  if (manifest === null) return null;
  const stored = new Map((await backups.list(folder)).map(({ key, size }) => [key, size]));
  if (manifest.parts.some(({ name, bytes }) => stored.get(`${folder}${name}`) !== bytes)) {
    return null;
  }
  const files: ArchiveFile[] = [
    {
      name: MANIFEST,
      size: manifest.bytes.length,
      open: async () => new Blob([manifest.bytes]).stream(),
    },
    ...manifest.parts.map(({ name, bytes }) => ({
      name,
      size: bytes,
      open: async () => {
        const part = await backups.open(`${folder}${name}`);
        if (part === null) throw new Error('A part is gone.');
        if (part.size !== bytes) {
          await part.body.cancel();
          throw new Error('A part has another size.');
        }
        return part.body;
      },
    })),
  ];
  return {
    sha256: manifest.sha256,
    size: archiveSize(files.map(({ size }) => size)),
    start: () =>
      streamArchive(files, takenAt, (error) =>
        scope.logger.warn({
          event: 'backup.download_broken',
          errorName: error instanceof Error ? error.name : 'unknown',
        }),
      ),
    cancel: async () => {},
  };
}

export async function startDownload(
  deps: Pick<AppDeps, 'db' | 'backups'>,
  scope: RequestScope,
  caller: Principal,
  key: string,
  now: number = Date.now(),
): Promise<BackupDownload> {
  const backup = parseBackupKey(key);
  if (backup === null) throw new AppError(404, 'not_found');
  const { takenAt, folder, fileName } = backup;
  const held =
    folder === null
      ? await openFile(deps.backups, key)
      : await openFolder(deps.backups, scope, folder, takenAt);
  if (held === null) throw new AppError(404, 'not_found');
  try {
    await deps.db.commit([
      auditEntry(scope, {
        action: 'backup.downloaded',
        actorId: caller.personId,
        subjectId: caller.personId,
        occurredAt: now,
        details: { takenAt, bytes: held.size, sha256: held.sha256 },
      }),
    ]);
  } catch (error) {
    await held.cancel();
    throw error;
  }
  return { fileName, size: held.size, body: held.start() };
}
