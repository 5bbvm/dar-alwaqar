// Source scan (R3): the application's SQL never contains DROP, ALTER, PRAGMA or REPLACE, so a
// compromised code path cannot drop the audit triggers or rewrite an audit row, and the audit
// repository is exactly one INSERT into the log. No API source can write the MFA phase that opens a
// password-only enrolment (T0.5b R5 S1). Migrations are exempt; `testing/` and scripts are not
// scanned (the maintenance commands are the phase's only writers).
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  extractSqlTemplates,
  forbiddenSql,
  mfaPhaseWriteOffences,
  tableOwner,
  tableWrites,
} from './testing/sql-scan.ts';

const root = fileURLToPath(new URL('./', import.meta.url));

/** Non-test source files under src, except testing/ (which is test code). */
function sourceFiles(): { path: string; source: string }[] {
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .map((entry) => entry.replaceAll('\\', '/'))
    .filter(
      (path) =>
        path.endsWith('.ts') &&
        !path.endsWith('.test.ts') &&
        !path.endsWith('.workerd.ts') &&
        !path.endsWith('.cases.ts') &&
        !path.startsWith('testing/'),
    )
    .map((path) => ({ path, source: readFileSync(`${root}${path}`, 'utf8') }));
}

describe('mfaPhaseWriteOffences', () => {
  const offences = (source: string) => mfaPhaseWriteOffences(source).length;
  /** A `${name}` expression as it appears in source code. */
  const bound = (name: string): string => ['$', '{', name, '}'].join('');
  /** A sql`...` template as it appears in source code. */
  const template = (text: string): string => ['sql`', text, '`'].join('');

  it('accepts a literal active or recovering phase, and reads that compare a bound phase', () => {
    for (const text of [
      `UPDATE mfa_state SET phase = 'recovering' WHERE person_id = ${bound('p')}`,
      `UPDATE mfa_state SET phase = 'active', activated_at = ${bound('n')} WHERE person_id = ${bound('p')} AND phase = ${bound('q')}`,
      `INSERT INTO mfa_state (person_id, phase) VALUES (${bound('p')}, 'recovering')`,
      `UPDATE mfa_state SET delay_until = ${bound('d')} WHERE person_id = ${bound('p')}`,
      `INSERT INTO mfa_pending (x) SELECT 1 WHERE EXISTS (SELECT 1 FROM mfa_state WHERE phase = ${bound('q')})`,
      `INSERT INTO mfa_state (person_id, phase) VALUES (${bound('p')}, 'recovering') ON CONFLICT (person_id) DO UPDATE SET phase = 'recovering' WHERE phase = ${bound('q')}`,
    ]) {
      expect(offences(template(text)), text).toBe(0);
    }
  });

  it('flags a bound or forbidden phase in a write', () => {
    for (const text of [
      `UPDATE mfa_state SET phase = ${bound('phase')} WHERE person_id = ${bound('p')}`,
      `UPDATE mfa_state SET phase = 'awaiting_first_enrolment'`,
      `INSERT INTO mfa_state (person_id, phase) VALUES (${bound('p')}, ${bound('phase')})`,
      `INSERT INTO mfa_state (person_id, phase) VALUES (${bound('p')}, 'recovering') ON CONFLICT (person_id) DO UPDATE SET phase = ${bound('phase')}`,
      // The literal only in the DO UPDATE clause: the inserted row binds its phase.
      `INSERT INTO mfa_state (person_id, phase) VALUES (${bound('p')}, ${bound('phase')}) ON CONFLICT (person_id) DO UPDATE SET phase = 'recovering'`,
      `INSERT OR IGNORE INTO mfa_state (person_id, phase) VALUES (${bound('p')}, ${bound('phase')})`,
      `UPDATE OR IGNORE mfa_state SET phase = ${bound('phase')}`,
    ]) {
      expect(offences(template(text)), text).toBe(1);
    }
  });
});

describe('tableWrites and tableOwner (S6)', () => {
  it('finds every written table, and names the owner of the covered ones', () => {
    const source = [
      'sql`INSERT INTO mfa_codes (a) SELECT 1 FROM people`',
      'sql`UPDATE sessions SET x = 1`',
      'sql`DELETE FROM audit_notice_marks WHERE 1`',
      'sql`SELECT * FROM accounts`',
    ].join(';');
    expect(tableWrites(source).map((write) => write.table)).toEqual([
      'mfa_codes',
      'sessions',
      'audit_notice_marks',
    ]);
    expect(tableOwner('mfa_codes')).toBe('modules/mfa/repository.ts');
    expect(tableOwner('account_roles')).toBe('modules/accounts/repository.ts');
    expect(tableOwner('audit_log')).toBe('modules/audit/repository.ts');
    expect(tableOwner('people')).toBe('modules/people/repository.ts');
    expect(tableOwner('students')).toBe('modules/people/repository.ts');
    expect(tableOwner('retired_login_codes')).toBeNull();
  });

  it('sees through OR clauses, schema prefixes and quotes, and ignores an upsert’s DO UPDATE', () => {
    const source = [
      'sql`INSERT OR IGNORE INTO sessions (a) VALUES (1)`',
      'sql`UPDATE OR ABORT accounts SET a = 1`',
      'sql`DELETE FROM main.account_roles WHERE 1`',
      'sql`INSERT INTO "audit_log" (a) VALUES (1)`',
      'sql`UPDATE [mfa_state] SET a = 1`',
      'sql`INSERT INTO mfa_codes (a) VALUES (1) ON CONFLICT (a) DO UPDATE SET a = 2`',
    ].join(';');
    expect(tableWrites(source).map((write) => write.table)).toEqual([
      'sessions',
      'accounts',
      'account_roles',
      'audit_log',
      'mfa_state',
      'mfa_codes',
    ]);
  });
});

describe('extractSqlTemplates', () => {
  it('returns the literal text of each template and drops the expressions', () => {
    const [first] = extractSqlTemplates(
      `const q = sql\`SELECT \${a + b} FROM t WHERE x = \${y}\`;`,
    );
    expect(first?.text).toBe('SELECT   FROM t WHERE x =  ');
  });

  it('finds a template nested in an expression as a template of its own', () => {
    const found = extractSqlTemplates(`sql\`A \${cond ? sql\`B\` : sql\`C \${sql\`D\`}\`} E\``);
    expect(found.map((template) => template.text.replaceAll(/\s+/g, ' ').trim())).toEqual([
      'A E',
      'B',
      'C',
      'D',
    ]);
  });

  it('ignores code that is not a sql template, such as a comment or another tag', () => {
    expect(
      extractSqlTemplates('// sql DROP TABLE x\nconst a = html`DROP`; const b = "DROP";'),
    ).toEqual([]);
  });

  it('handles escapes, and refuses an unterminated template', () => {
    expect(extractSqlTemplates('sql`a \\` b`')[0]?.text).toBe('a \\` b');
    expect(() => extractSqlTemplates('sql`never closed')).toThrow('unterminated');
  });
});

describe('forbiddenSql', () => {
  it.each([
    'DROP TRIGGER audit_log_no_update',
    'drop table x',
    'ALTER TABLE x ADD COLUMN y',
    'PRAGMA foreign_keys = OFF',
    'REPLACE INTO audit_log (id) VALUES (1)',
    'INSERT OR REPLACE INTO audit_log (id) VALUES (1)',
    'insert   or\n replace into t',
  ])('rejects %j', (text) => {
    expect(forbiddenSql(text)).not.toBeNull();
  });

  it.each([
    "SELECT replace(name, 'a', 'b') FROM people",
    'UPDATE t SET dropped = 1',
    'SELECT pragmatic FROM t',
    'INSERT INTO t (altered) VALUES (1)',
    'INSERT INTO t VALUES (1) ON CONFLICT DO UPDATE SET a = 1',
  ])('accepts %j: whole words only, and the replace() function is fine', (text) => {
    expect(forbiddenSql(text)).toBeNull();
  });
});

describe('the application source', () => {
  const files = sourceFiles();

  it('scans real files, so the checks below are not vacuous', () => {
    const paths = files.map((file) => file.path);
    expect(paths).toContain('modules/audit/repository.ts');
    expect(paths).toContain('modules/accounts/repository.ts');
    const templates = files.flatMap((file) => extractSqlTemplates(file.source));
    expect(templates.length).toBeGreaterThan(20);
  });

  it('writes no DROP, ALTER, PRAGMA or REPLACE anywhere', () => {
    const offences = files.flatMap((file) =>
      extractSqlTemplates(file.source)
        .map((template) => ({ file: file.path, keyword: forbiddenSql(template.text) }))
        .filter((offence) => offence.keyword !== null),
    );
    expect(offences).toEqual([]);
  });

  it('keeps the audit repository to one INSERT into audit_log, with no UPDATE or DELETE of it', () => {
    const repository = files.find((file) => file.path === 'modules/audit/repository.ts');
    const texts = extractSqlTemplates(repository?.source ?? '').map((template) => template.text);
    expect(texts.filter((text) => /\bINSERT\s+INTO\s+audit_log\b/i.test(text))).toHaveLength(1);
    expect(
      texts.filter((text) => /\b(?:UPDATE|DELETE)\b/i.test(text) && /\baudit_log\b/i.test(text)),
    ).toEqual([]);
  });

  // The whole source, not just the sql templates: a write that binds the phase as a parameter would
  // pass a template-only scan. Only the phase list and the gate's read may name it.
  it('names the first-enrolment phase only in the mfa model and the gate that reads it (R5 S1)', () => {
    const naming = files
      .filter((file) => file.source.includes('awaiting_first_enrolment'))
      .map((file) => file.path)
      .sort();
    expect(naming).toEqual(['modules/mfa/model.ts', 'modules/mfa/service/gate.ts']);
    const gate = files.find((file) => file.path === 'modules/mfa/service/gate.ts')?.source ?? '';
    expect(gate).not.toMatch(/\b(?:INSERT|UPDATE)\b/);
  });

  it('writes mfa_state only with a literal active or recovering phase, never a bound one (R5 S1)', () => {
    const offences = files.flatMap((file) =>
      mfaPhaseWriteOffences(file.source).map(() => file.path),
    );
    expect(offences).toEqual([]);
  });

  it('never emits the deprecated admin_login_unavailable: only its fixed title names it (T0.5b)', () => {
    const naming = files
      .filter((file) => file.source.includes('admin_login_unavailable'))
      .map((file) => file.path);
    expect(naming).toEqual(['platform/http/problem.ts']);
  });

  it('writes each owned table only from its owning repository (T0.5b S6)', () => {
    const offences = files.flatMap((file) =>
      tableWrites(file.source)
        .filter((write) => {
          const owner = tableOwner(write.table);
          return owner !== null && owner !== file.path;
        })
        .map((write) => `${file.path}: ${write.table}`),
    );
    expect(offences).toEqual([]);
    const written = new Set(files.flatMap((file) => tableWrites(file.source).map((w) => w.table)));
    expect(written).toContain('mfa_state');
    expect(written).toContain('sessions');
    // Fail closed: every write target is a table the migrations create, so a form the pattern
    // misreads shows up here instead of slipping past the owner rule.
    const migrations = fileURLToPath(new URL('../migrations/', import.meta.url));
    const tables = new Set(
      readdirSync(migrations)
        .filter((name) => name.endsWith('.sql'))
        .flatMap((name) =>
          [...readFileSync(`${migrations}${name}`, 'utf8').matchAll(/CREATE TABLE (\w+)/gi)].map(
            (match) => (match[1] ?? '').toLowerCase(),
          ),
        ),
    );
    expect(tables.size).toBeGreaterThan(5);
    expect([...written].filter((table) => !tables.has(table))).toEqual([]);
  });

  it('touches audit_log nowhere outside the audit repository, but for the backup (D-108)', () => {
    const touching = files
      .filter((file) =>
        extractSqlTemplates(file.source).some((template) => /\baudit_log\b/i.test(template.text)),
      )
      .map((file) => file.path);
    expect(touching.toSorted()).toEqual([
      'modules/audit/repository.ts',
      'modules/backup/repository.ts',
    ]);
    const backup = files.find((file) => file.path === 'modules/backup/repository.ts');
    const texts = extractSqlTemplates(backup?.source ?? '').map((template) => template.text);
    expect(texts.length).toBeGreaterThan(5);
    for (const text of texts) expect(text).toMatch(/^SELECT /);
  });

  it('reads the unparsed snapshot only in the backup repository (D-108)', () => {
    const callers = files
      .filter((file) => /\.snapshot\(/.test(file.source))
      .map((file) => file.path);
    expect(callers).toEqual(['modules/backup/repository.ts']);
  });
});
