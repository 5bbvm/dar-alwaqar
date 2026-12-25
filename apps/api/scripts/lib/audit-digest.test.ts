// `audit:digest` (T0.8e, D-109): the digest of a decrypted backup's audit rows must equal the one the
// nightly job computes over the same rows, so the two can be compared. It refuses a cut or foreign
// file and never repeats its input. Synthetic rows only.
import { describe, expect, it } from 'vitest';
import {
  canonicalLine,
  chainText,
  DIGEST_COLUMNS as MODEL_COLUMNS,
} from '../../src/modules/audit/model/digest.ts';
import { encodeBackup, INCLUDED_TABLES } from '../../src/modules/backup/model/format.ts';
import { sha256Hex } from '../../src/platform/crypto/digest.ts';
import {
  DIGEST_COLUMNS,
  DigestInputError,
  digestOfBackup,
  parseDigestArgs,
} from './audit-digest.ts';

const SECRET = 'synthetic-child-name-marker';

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
function backupText(rows = auditRows): string {
  return encodeBackup({
    environment: 'staging',
    takenAt: 1_700_000_000_000,
    migrations: ['0001_init.sql'],
    tables: INCLUDED_TABLES.map((table) => ({
      ...table,
      rows: table.name === 'audit_log' ? rows : [],
    })),
  }).text;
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
    expect(await digestOfBackup(backupText())).toEqual({
      firstId: 1,
      lastId: 8,
      rows: 5,
      sha256: await modelHash(null),
    });
  });

  it('recomputes one nightly digest from --after, --up-to and --prev', async () => {
    const prev = 'd'.repeat(64);
    const range = auditRows.filter(({ id }) => id > 2 && id <= 5);
    expect(await digestOfBackup(backupText(), { after: 2, upTo: 5, prev })).toEqual({
      firstId: 3,
      lastId: 5,
      rows: 2,
      sha256: await modelHash(prev, range),
    });
  });

  it('hashes an empty range as the job does', async () => {
    expect(await digestOfBackup(backupText(), { after: 8 })).toEqual({
      firstId: null,
      lastId: null,
      rows: 0,
      sha256: await modelHash(null, []),
    });
  });

  it('changes when any old row was rewritten', async () => {
    const rewritten = auditRows.map((row) => (row.id === 2 ? { ...row, details: '{"x":1}' } : row));
    expect((await digestOfBackup(backupText(rewritten))).sha256).not.toBe(await modelHash(null));
  });

  it('reads a file with a byte-order mark and Windows line ends', async () => {
    const windows = `\uFEFF${backupText().replaceAll('\n', '\r\n')}`;
    expect((await digestOfBackup(windows)).sha256).toBe(await modelHash(null));
  });

  it.each([
    ['an empty input', ''],
    ['an encrypted file', `age-encryption.org/v1\n-> X25519 ${SECRET}\n`],
    ['a cut file', backupText().split('\n').slice(0, -3).join('\n')],
    [
      'a file with a line added',
      backupText().split('\n').toSpliced(1, 0, `["${SECRET}"]`).join('\n'),
    ],
    ['a header without the audit log', backupText().replace('"audit_log"', '"audit_logs"')],
  ])('refuses %s, without repeating it', async (_name, text) => {
    const failure = digestOfBackup(text);
    await expect(failure).rejects.toBeInstanceOf(DigestInputError);
    await expect(failure).rejects.not.toThrow(SECRET);
  });

  it('refuses an audit row without a numeric ID', async () => {
    const text = backupText([
      { ...(auditRows[0] as (typeof auditRows)[number]), id: '1' as unknown as number },
    ]);
    await expect(digestOfBackup(text)).rejects.toThrow('no numeric ID');
  });
});

describe('parseDigestArgs', () => {
  it('reads the three options', () => {
    expect(parseDigestArgs([])).toEqual({});
    expect(parseDigestArgs(['--after', '12', '--up-to', '40', '--prev', 'e'.repeat(64)])).toEqual({
      after: 12,
      upTo: 40,
      prev: 'e'.repeat(64),
    });
  });

  it.each([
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
