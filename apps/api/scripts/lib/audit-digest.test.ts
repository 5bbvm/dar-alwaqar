// `audit:digest` (T0.8e, D-109): the digest of a decrypted backup's audit rows must equal the one the
// nightly job computes over the same rows, so the two can be compared. Synthetic rows only.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  canonicalLine,
  chainText,
  DIGEST_COLUMNS as MODEL_COLUMNS,
} from '../../src/modules/audit/model/digest.ts';
import { INCLUDED_TABLES } from '../../src/modules/backup/model/format.ts';
import { sha256Hex } from '../../src/platform/crypto/digest.ts';
import { encodeBackupV1 } from '../../src/testing/backup-v1.ts';
import {
  DIGEST_COLUMNS,
  DigestInputError,
  digestOfBackup,
  parseDigestArgs,
} from './audit-digest.ts';
import { type Backup, parseBackup } from './backup-import.ts';
import { migrationNames } from './remote-d1.ts';

const NAMES = migrationNames(join(import.meta.dirname, '..', '..', 'migrations'));

const auditRows = [1, 2, 3, 5, 8].map((id) => ({
  id,
  occurred_at: 1_700_000_000_000 + id,
  actor_id: id === 2 ? null : `${'a'.repeat(31)}${id}`,
  action: 'mfa.enrolled',
  subject_type: 'person',
  subject_id: `${'b'.repeat(31)}${id}`,
  request_id: `${'c'.repeat(31)}${id}`,
  details: id === 3 ? '{"note":"ünïcode \\"quoted\\""}' : '{}',
}));

/** A backup of every included table, the audit log holding the rows above. */
function opened(rows = auditRows): Backup {
  const text = encodeBackupV1({
    environment: 'staging',
    takenAt: 1_700_000_000_000,
    migrations: NAMES,
    tables: INCLUDED_TABLES.map((table) => ({
      ...table,
      rows: table.name === 'audit_log' ? rows : [],
    })),
  });
  return parseBackup(text);
}

/** The nightly job's hash, from the model's own canonical form. */
const modelHash = (prev: string | null, rows = auditRows) =>
  sha256Hex(
    chainText(
      prev,
      rows.map((row) =>
        canonicalLine({
          id: row.id,
          occurredAt: row.occurred_at,
          actorId: row.actor_id,
          action: row.action,
          subjectType: row.subject_type,
          subjectId: row.subject_id,
          requestId: row.request_id,
          details: row.details,
        }),
      ),
    ),
  );

describe('digestOfBackup', () => {
  it("keeps the audit model's column list, which the backup carries in full (D-084 copy)", () => {
    expect(DIGEST_COLUMNS).toEqual(MODEL_COLUMNS);
    const audit = INCLUDED_TABLES.find(({ name }) => name === 'audit_log');
    expect(audit?.columns).toEqual(expect.arrayContaining([...MODEL_COLUMNS]));
  });

  it("equals the nightly job's hash over the same rows", async () => {
    expect(await digestOfBackup(opened())).toEqual({
      firstId: 1,
      lastId: 8,
      rows: 5,
      sha256: await modelHash(null),
    });
  });

  it('recomputes one nightly digest from --after, --up-to and --prev', async () => {
    const prev = 'd'.repeat(64);
    const range = auditRows.filter(({ id }) => id > 2 && id <= 5);
    expect(await digestOfBackup(opened(), { after: 2, upTo: 5, prev })).toEqual({
      firstId: 3,
      lastId: 5,
      rows: 2,
      sha256: await modelHash(prev, range),
    });
  });

  it('hashes an empty range as the job does', async () => {
    expect(await digestOfBackup(opened(), { after: 8 })).toEqual({
      firstId: null,
      lastId: null,
      rows: 0,
      sha256: await modelHash(null, []),
    });
  });

  it('changes when any old row was rewritten', async () => {
    const rewritten = auditRows.map((row) => (row.id === 2 ? { ...row, details: '{"x":1}' } : row));
    expect((await digestOfBackup(opened(rewritten))).sha256).not.toBe(await modelHash(null));
  });

  it('refuses a backup without the audit log', async () => {
    const { migrations, tables } = opened();
    const others = tables.filter(({ name }) => name !== 'audit_log');
    await expect(digestOfBackup({ migrations, tables: others })).rejects.toThrow(DigestInputError);
  });
});

describe('parseDigestArgs', () => {
  it('reads the file and the three options', () => {
    expect(parseDigestArgs(['--file', 'b.tar', '--sha256', 'AB'])).toEqual({
      file: 'b.tar',
      sha256: 'AB',
    });
    expect(
      parseDigestArgs([
        '--after',
        '12',
        '--file',
        'b',
        '--sha256',
        'ab',
        '--up-to',
        '40',
        '--prev',
        'e'.repeat(64),
      ]),
    ).toEqual({
      file: 'b',
      sha256: 'ab',
      after: 12,
      upTo: 40,
      prev: 'e'.repeat(64),
    });
  });

  it.each([
    [[]],
    [['--file']],
    [['--file', 'b']],
    [['--sha256', 'ab']],
    [['--after', '12']],
    [['--after']],
    [['--after', '-1']],
    [['--up-to', '1e3']],
    [['--prev', 'E'.repeat(64)]],
    [['--prev', 'e'.repeat(63)]],
    [['--key', 'x']],
  ])('refuses %j', (args) => {
    expect(() => parseDigestArgs(args)).toThrow(DigestInputError);
  });
});
