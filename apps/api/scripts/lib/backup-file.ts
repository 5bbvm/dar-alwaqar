// A backup as the operator holds it (D-110, D-130): the single file of format 1, or format 2's manifest
// and encrypted parts, in the archive the app downloads or in a folder copied from the bucket. Everything
// is checked against the recorded SHA-256 before a key is asked for, and decrypted in memory only.
// Maintenance tooling, not request code.
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { AgeKeyError, decryptAge, identityFingerprint } from '../../src/platform/crypto/age.ts';
import {
  type Backup,
  BackupFileError,
  type Manifest,
  parseBackup,
  parseManifest,
  parseParts,
} from './backup-import.ts';

/** Far above any backup the export can write, so only a wrong or hostile file reaches it. */
const MAX_BYTES = 500_000_000;
const MANIFEST = 'manifest.json';
const PART = /^part-\d{4}\.age$/;
const AGE = 'age-encryption.org/v1\n';

export type BackupFile =
  | { readonly format: 1; readonly sha256: string; readonly ciphertext: Uint8Array }
  | {
      readonly format: 2;
      /** The manifest's: it lists the hash of every part. */
      readonly sha256: string;
      readonly manifest: Manifest;
      /** In the manifest's order, each one checked against it. */
      readonly parts: readonly Uint8Array[];
    };

const sha256Of = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

const utf8 = (bytes: Uint8Array, what: string): string => {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new BackupFileError(`The ${what} is not UTF-8 text.`);
  }
};

const BLOCK = 512;
const isEmpty = (block: Uint8Array): boolean => block.every((byte) => byte === 0);

/** The files of an uncompressed tar archive as the app writes it: plain files, no folders, no links. */
export function readArchive(bytes: Uint8Array): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  const field = (header: Uint8Array, start: number, length: number): string =>
    Buffer.from(header.subarray(start, start + length))
      .toString('latin1')
      .replace(/\0.*$/s, '');
  let at = 0;
  for (;;) {
    const header = bytes.subarray(at, at + BLOCK);
    if (header.length < BLOCK) throw new BackupFileError('The archive is cut.');
    if (isEmpty(header)) break;
    const name = field(header, 0, 100);
    const size = field(header, 124, 12).trim();
    if (field(header, 257, 5) !== 'ustar' || header[156] !== 0x30 || !/^[0-7]{1,11}$/.test(size)) {
      throw new BackupFileError('This is neither an encrypted backup nor its archive.');
    }
    if (files.has(name)) throw new BackupFileError('The archive repeats a file.');
    const length = Number.parseInt(size, 8);
    const start = at + BLOCK;
    if (start + length > bytes.length) throw new BackupFileError('The archive is cut.');
    files.set(name, bytes.subarray(start, start + length));
    at = start + Math.ceil(length / BLOCK) * BLOCK;
  }
  if (!isEmpty(bytes.subarray(at))) {
    throw new BackupFileError('The archive holds something after its end.');
  }
  return files;
}

function readFolder(folder: string): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  let total = 0;
  for (const name of readdirSync(folder)) {
    const path = join(folder, name);
    const stat = lstatSync(path);
    if ((name !== MANIFEST && !PART.test(name)) || !stat.isFile()) {
      throw new BackupFileError('The folder must hold the manifest and its parts, nothing else.');
    }
    total += stat.size;
    if (total > MAX_BYTES) throw new BackupFileError('That is too large to be a backup.');
    files.set(name, readFileSync(path));
  }
  return files;
}

/** Checks the parts against the manifest: none missing, none more, each one of its size and hash. */
export function fromFiles(files: ReadonlyMap<string, Uint8Array>): BackupFile {
  const bytes = files.get(MANIFEST);
  if (bytes === undefined) {
    throw new BackupFileError('There is no manifest: without it, this is not a whole backup.');
  }
  const manifest = parseManifest(utf8(bytes, 'manifest'));
  const parts = manifest.parts.map((part) => {
    const content = files.get(part.name);
    if (content === undefined) throw new BackupFileError(`${part.name} is missing.`);
    if (content.length !== part.bytes || sha256Of(content) !== part.sha256) {
      throw new BackupFileError(`${part.name} is not the part the manifest lists.`);
    }
    return content;
  });
  if (files.size !== parts.length + 1) {
    throw new BackupFileError('There are files the manifest does not list.');
  }
  return { format: 2, sha256: sha256Of(bytes), manifest, parts };
}

/** The hash as the operator typed it: some tools print it in capitals, or with spaces between bytes. */
export const recordedHash = (typed: string): string => typed.replaceAll(' ', '').toLowerCase();

/** Refuses a backup that is not the recorded one: anyone with the public key can make a valid one. */
export function assertRecorded(file: BackupFile, recorded: string): void {
  if (file.sha256 !== recordedHash(recorded)) {
    throw new BackupFileError(
      "This backup's SHA-256 is not the recorded one: it is another backup, or it was changed.",
    );
  }
}

/**
 * Reads what `--file` names, once. A link is refused. A relative path starts at the folder the command
 * was typed in (`INIT_CWD`), because pnpm runs a package's script in the package's own folder.
 */
export function readBackupFile(
  named: string,
  typedIn: string = process.env['INIT_CWD'] ?? process.cwd(),
): BackupFile {
  const path = resolve(typedIn, named);
  let stat: ReturnType<typeof lstatSync>;
  try {
    stat = lstatSync(path);
  } catch {
    throw new BackupFileError('There is no backup at that path.');
  }
  if (stat.isDirectory()) return fromFiles(readFolder(path));
  if (!stat.isFile()) throw new BackupFileError('The backup must be a regular file or a folder.');
  if (stat.size > MAX_BYTES) throw new BackupFileError('That is too large to be a backup.');
  const bytes = readFileSync(path);
  return bytes.subarray(0, AGE.length).toString('latin1') === AGE
    ? { format: 1, sha256: sha256Of(bytes), ciphertext: bytes }
    : fromFiles(readArchive(bytes));
}

/** The question for the private key; format 2 says which one. */
export const keyQuestion = (file: BackupFile): string =>
  file.format === 1
    ? 'Age private key of this environment (hidden): '
    : `Age private key with fingerprint ${file.manifest.recipient} (hidden): `;

/** Decrypts and parses, in memory. JavaScript cannot wipe the key: the caller drops it. */
export async function openBackup(file: BackupFile, identity: string): Promise<Backup> {
  const decrypt = async (ciphertext: Uint8Array): Promise<string> => {
    const plaintext = await decryptAge(ciphertext, identity).catch((error: unknown) => {
      if (error instanceof AgeKeyError) throw error;
      throw new BackupFileError('It could not be decrypted with that key, or it is damaged.');
    });
    return utf8(plaintext, 'decrypted backup');
  };
  if (file.format === 1) return parseBackup(await decrypt(file.ciphertext));
  const { recipient } = file.manifest;
  const typed = await identityFingerprint(identity);
  if (typed !== recipient) {
    throw new BackupFileError(
      `This backup needs the key with fingerprint ${recipient}; the one typed has ${typed}.`,
    );
  }
  const texts: string[] = [];
  for (const part of file.parts) texts.push(await decrypt(part));
  return parseParts(file.manifest, texts);
}
