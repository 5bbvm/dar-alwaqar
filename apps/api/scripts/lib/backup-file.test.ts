// A backup as the operator holds it (T2.0, D-130): both formats, the archive and the folder, and every way
// a part can be missing, swapped or changed. The files are written here by hand, as the format's
// description says. Synthetic data only.
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Encrypter, generateX25519Identity, identityToRecipient } from 'age-encryption';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { keyFingerprint } from '../../src/platform/crypto/age.ts';
import {
  assertRecorded,
  fromFiles,
  keyQuestion,
  openBackup,
  readArchive,
  readBackupFile,
} from './backup-file.ts';
import { BackupFileError, parseBackup, tablesAt } from './backup-import.ts';
import { migrationNames } from './remote-d1.ts';

const NAMES = migrationNames(join(import.meta.dirname, '..', '..', 'migrations'));
const folder = mkdtempSync(join(tmpdir(), 'dar-alwaqar-backup-file-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const bytesOf = (text: string) => new TextEncoder().encode(text);

let identity = '';
let encrypt: (text: string) => Promise<Uint8Array>;
let files: Map<string, Uint8Array>;

const CODES = ['10000001', '10000002', '10000003', '10000004', '10000005'];
const header = (format: number) => ({
  format,
  environment: 'staging',
  takenAt: 1_800_000_000_000,
  migrations: NAMES,
  tables: tablesAt(NAMES).map(({ name, columns }) => ({
    name,
    columns,
    rows: name === 'retired_login_codes' ? CODES.length : 0,
  })),
});
const lines = (codes: readonly string[]) =>
  codes.map((code) => `${JSON.stringify([code])}\n`).join('');

type ManifestJson = ReturnType<typeof header> & { parts: Record<string, unknown>[] };
/** The files with a changed manifest, which then has another hash of its own. */
function withManifest(change: (manifest: ManifestJson) => void): Map<string, Uint8Array> {
  const copy = new Map(files);
  const manifest = JSON.parse(new TextDecoder().decode(files.get('manifest.json'))) as ManifestJson;
  change(manifest);
  return copy.set('manifest.json', bytesOf(JSON.stringify(manifest)));
}

function tar(entries: Iterable<readonly [string, Uint8Array]>, type = '0'): Uint8Array {
  const blocks: Uint8Array[] = [];
  for (const [name, content] of entries) {
    const head = new Uint8Array(512);
    head.set(bytesOf(name), 0);
    head.set(bytesOf(content.length.toString(8).padStart(11, '0')), 124);
    head.set(bytesOf(type), 156);
    head.set(bytesOf('ustar\u000000'), 257);
    blocks.push(head, content, new Uint8Array((512 - (content.length % 512)) % 512));
  }
  blocks.push(new Uint8Array(1024));
  return Buffer.concat(blocks);
}

beforeAll(async () => {
  identity = await generateX25519Identity();
  const recipient = await identityToRecipient(identity);
  encrypt = async (text) => {
    const encrypter = new Encrypter();
    encrypter.addRecipient(recipient);
    return encrypter.encrypt(text);
  };
  files = new Map();
  const parts = [];
  for (const [index, codes] of [CODES.slice(0, 3), CODES.slice(3)].entries()) {
    const name = `part-000${index + 1}.age`;
    const content = await encrypt(lines(codes));
    files.set(name, content);
    parts.push({ name, sha256: sha(content), bytes: content.length, rows: codes.length });
  }
  const fingerprint = await keyFingerprint(recipient);
  files.set(
    'manifest.json',
    bytesOf(JSON.stringify({ ...header(2), recipient: fingerprint, parts })),
  );
});

const codesIn = (backup: Awaited<ReturnType<typeof openBackup>>) =>
  backup.tables.find(({ name }) => name === 'retired_login_codes')?.rows.flat();

describe('readBackupFile', () => {
  it('opens format 2 from the archive and from a folder, under the manifest’s hash', async () => {
    const recorded = sha(files.get('manifest.json') ?? new Uint8Array());
    const archive = join(folder, 'backup.tar');
    writeFileSync(archive, tar(files));
    const copied = join(folder, 'copied');
    mkdirSync(copied);
    for (const [name, content] of files) writeFileSync(join(copied, name), content);
    for (const path of [archive, copied]) {
      const file = readBackupFile(path);
      expect(file.sha256).toBe(recorded);
      const backup = await openBackup(file, identity);
      expect(codesIn(backup)).toEqual(CODES);
      expect(backup).toMatchObject({ environment: 'staging', rowCount: 5, absentTables: [] });
    }
    writeFileSync(join(copied, 'notes.txt'), 'x');
    expect(() => readBackupFile(copied)).toThrow('nothing else');
  });

  it('opens a file of format 1 as before', async () => {
    const text = `${JSON.stringify(header(1))}\n${lines(CODES)}{"end":true,"rows":5}\n`;
    const path = join(folder, 'old.age');
    const content = await encrypt(text);
    writeFileSync(path, content);
    const file = readBackupFile(path);
    expect(file.sha256).toBe(sha(content));
    expect(await openBackup(file, identity)).toEqual(parseBackup(text));
  });

  it('reads a relative path from the folder the command was typed in', () => {
    writeFileSync(join(folder, 'relative.tar'), tar(files));
    expect(readBackupFile('relative.tar', folder).format).toBe(2);
  });

  it('accepts only the recorded backup, however its hash was typed', () => {
    const file = fromFiles(files);
    const spaced = file.sha256.toUpperCase().replace(/(..)/g, '$1 ');
    expect(() => assertRecorded(file, spaced)).not.toThrow();
    expect(() => assertRecorded(file, 'ab'.repeat(32))).toThrow('not the recorded one');
  });

  it('refuses a path with nothing there, and a file that is no backup', () => {
    expect(() => readBackupFile(join(folder, 'missing'))).toThrow('no backup at that path');
    const other = join(folder, 'other');
    writeFileSync(other, 'x'.repeat(2_000));
    expect(() => readBackupFile(other)).toThrow('neither an encrypted backup nor its archive');
  });

  it('refuses another key, without a word of the content', async () => {
    const other = await generateX25519Identity();
    const file = fromFiles(files);
    const own = await keyFingerprint(await identityToRecipient(identity));
    expect(keyQuestion(file)).toContain(own);
    // Said by name before anything is decrypted.
    await expect(openBackup(file, other)).rejects.toThrow(`needs the key with fingerprint ${own}`);
    await expect(openBackup(file, 'AGE-PLUGIN-X')).rejects.toThrow('not an age private key');
    await expect(openBackup(file, 'AGE-SECRET-KEY-1QQQ')).rejects.toThrow('not an age private key');
    // A manifest that names the wrong key does not open it either.
    const claimed = await keyFingerprint(await identityToRecipient(other));
    const forged = fromFiles(withManifest((m) => Object.assign(m, { recipient: claimed })));
    await expect(openBackup(forged, other)).rejects.toThrow('could not be decrypted with that key');
  });
});

describe('the parts against the manifest', () => {
  const changed = (change: (copy: Map<string, Uint8Array>) => void) => {
    const copy = new Map(files);
    change(copy);
    return copy;
  };
  const get = (name: string) => files.get(name) ?? new Uint8Array();

  it.each<[string, () => Map<string, Uint8Array>, string]>([
    ['no manifest', () => changed((c) => c.delete('manifest.json')), 'no manifest'],
    ['a missing part', () => changed((c) => c.delete('part-0002.age')), 'part-0002.age is missing'],
    [
      'two parts swapped',
      () =>
        changed((c) => {
          c.set('part-0001.age', get('part-0002.age')).set('part-0002.age', get('part-0001.age'));
        }),
      'not the part the manifest lists',
    ],
    [
      'a part with one byte changed',
      () =>
        changed((c) => {
          const copy = Uint8Array.from(get('part-0001.age'));
          copy[copy.length - 1] = (copy.at(-1) ?? 0) ^ 1;
          c.set('part-0001.age', copy);
        }),
      'not the part the manifest lists',
    ],
    ['a file more', () => changed((c) => c.set('part-0003.age', get('part-0001.age'))), 'not list'],
    [
      'another format',
      () => withManifest((m) => Object.assign(m, { format: 3 })),
      'not format version 2',
    ],
    ['a field more', () => withManifest((m) => Object.assign(m, { x: 1 })), 'not a version 2'],
    [
      'no named key',
      () => withManifest((m) => Object.assign(m, { recipient: 'x' })),
      'names no key',
    ],
    [
      'parts out of order',
      () => withManifest((m) => m.parts.reverse()),
      'does not list part-0001.age in its place',
    ],
    [
      'a part under another name',
      () => withManifest((m) => Object.assign(m.parts[0] ?? {}, { name: '../part-0001.age' })),
      'in its place',
    ],
    [
      'other totals than the tables',
      () => withManifest((m) => Object.assign(m.parts[0] ?? {}, { rows: 2 })),
      "differ from the tables'",
    ],
  ])('refuses %s', (_label, make, message) => {
    expect(() => fromFiles(make())).toThrow(BackupFileError);
    expect(() => fromFiles(make())).toThrow(message);
  });

  it('refuses rows that differ from the manifest’s count, although the total is right', async () => {
    const file = fromFiles(
      withManifest((m) => {
        Object.assign(m.parts[0] ?? {}, { rows: 2 });
        Object.assign(m.parts[1] ?? {}, { rows: 3 });
      }),
    );
    await expect(openBackup(file, identity)).rejects.toThrow('another number of rows');
  });
});

describe('readArchive', () => {
  it.each<[string, () => Uint8Array, string]>([
    ['a cut archive', () => tar(files).subarray(0, 700), 'cut'],
    ['an archive without its end', () => tar(files).subarray(0, -1024), 'cut'],
    ['a link', () => tar(files, '2'), 'neither'],
    ['a repeated file', () => tar([...files, ...files]), 'repeats'],
    ['something after the end', () => Buffer.concat([tar(files), bytesOf('x')]), 'after its end'],
  ])('refuses %s', (_label, make, message) => {
    expect(() => readArchive(make())).toThrow(message);
  });
});
