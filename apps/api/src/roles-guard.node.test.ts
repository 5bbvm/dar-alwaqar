// Source scan (D-086): a change of roles is a change of privilege, so every writer of `account_roles`
// must delete the account's sessions in the same batch. The only writers allowed are the three
// repository members that do (`grantRole`, `revokeRole`, `eraseAccount`), and the two creators of
// new accounts where no session can exist yet: the first-admin bootstrap, and the end-to-end seed,
// which writes only to a fresh local database (T0.7 plan R2, S1). A future second writer fails here
// until it is added to this list in review. `testing/` and tests seed rows directly and are not scanned.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { accountRoleWrites, enclosingMember, extractSqlTemplates } from './testing/sql-scan.ts';

const srcRoot = fileURLToPath(new URL('./', import.meta.url));
const scriptsRoot = fileURLToPath(new URL('../scripts/', import.meta.url));

const REPOSITORY = 'modules/accounts/repository.ts';
/** Repository members allowed to write `account_roles`; each must also delete the account's sessions. */
const ALLOWED_MEMBERS = ['grantRole', 'revokeRole', 'eraseAccount'];
/**
 * The one member that writes the roles of a new account (T1.3a): its batch also inserts the account, whose
 * key refuses an existing one, so there is no session to end. Reviewed like the scripts below.
 */
const CREATING_MEMBER = 'createAccount';
const ACCOUNT_INSERT = /INSERT\s+INTO\s+accounts\b/i;
/**
 * Scripts that create accounts, so no session exists to end (named here, reviewed one by one). The
 * importer restores them into a database with no sessions; a restore's sign-in reset ends any (D-110).
 */
const CREATORS = [
  'scripts/lib/backup-import.ts',
  'scripts/lib/bootstrap.ts',
  'scripts/lib/e2e-seed.ts',
];
const SESSIONS_DELETE = /DELETE\s+FROM\s+sessions\s+WHERE\s+person_id\s*=/i;

interface Offence {
  readonly file: string;
  readonly reason: string;
}

/** The rule, over a set of files (path relative to its root, with the root's label). */
export function roleWriterOffences(
  files: readonly { readonly file: string; readonly source: string }[],
): Offence[] {
  const offences: Offence[] = [];
  for (const { file, source } of files) {
    for (const write of accountRoleWrites(source)) {
      if (CREATORS.includes(file)) continue; // creation: no session exists yet
      if (file !== `src/${REPOSITORY}`) {
        offences.push({ file, reason: `${write.statement} outside the accounts repository` });
        continue;
      }
      const member = enclosingMember(source, write.index);
      if (member?.name === CREATING_MEMBER) {
        const inserts = extractSqlTemplates(member.text).some(({ text }) =>
          ACCOUNT_INSERT.test(text),
        );
        if (!inserts || !write.statement.startsWith('INSERT')) {
          offences.push({
            file,
            reason: `${member.name} writes roles of an account it does not create`,
          });
        }
        continue;
      }
      if (member === null || !ALLOWED_MEMBERS.includes(member.name)) {
        offences.push({ file, reason: `${write.statement} in ${member?.name ?? 'no member'}` });
      } else if (
        // Only real SQL counts: a DELETE that appears in a comment or a plain string does not.
        !extractSqlTemplates(member.text).some((template) => SESSIONS_DELETE.test(template.text))
      ) {
        offences.push({ file, reason: `${member.name} does not delete the account's sessions` });
      }
    }
  }
  return offences;
}

function read(root: string, label: string): { file: string; source: string }[] {
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .map((entry) => entry.replaceAll('\\', '/'))
    .filter(
      (path) =>
        path.endsWith('.ts') &&
        !path.endsWith('.test.ts') &&
        !path.endsWith('.workerd.ts') &&
        !path.startsWith('testing/'),
    )
    .map((path) => ({ file: `${label}/${path}`, source: readFileSync(`${root}${path}`, 'utf8') }));
}

describe('writers of account_roles', () => {
  it('are only the repository members that end the sessions, the two creators and the importer', () => {
    const files = [...read(srcRoot, 'src'), ...read(scriptsRoot, 'scripts')];
    const writers = files.flatMap((file) =>
      accountRoleWrites(file.source).map((write) => `${file.file} ${write.statement}`),
    );
    // Not vacuous: the writers that exist are found.
    // The importer restores roles into a database with no sessions at all (D-110).
    expect(writers.sort()).toEqual([
      'scripts/lib/backup-import.ts INSERT INTO account_roles',
      'scripts/lib/bootstrap.ts INSERT INTO account_roles',
      'scripts/lib/e2e-seed.ts INSERT INTO account_roles',
      `src/${REPOSITORY} DELETE FROM account_roles`,
      `src/${REPOSITORY} DELETE FROM account_roles`,
      `src/${REPOSITORY} INSERT INTO account_roles`,
      `src/${REPOSITORY} INSERT INTO account_roles`,
    ]);
    expect(roleWriterOffences(files)).toEqual([]);
  });

  it('fails on a second writer, in a service, a route or another repository member', () => {
    const write = `sql\`DELETE FROM account_roles WHERE person_id = \${id}\``;
    expect(
      roleWriterOffences([
        { file: 'src/modules/accounts/service/x.ts', source: `const a = ${write};` },
      ]),
    ).toEqual([
      {
        file: 'src/modules/accounts/service/x.ts',
        reason: 'DELETE FROM account_roles outside the accounts repository',
      },
    ]);
    const repository = `export const r = {\n    sneaky: (id: string) => ${write},\n    grantRole: () => 1,\n};`;
    expect(roleWriterOffences([{ file: `src/${REPOSITORY}`, source: repository }])).toEqual([
      { file: `src/${REPOSITORY}`, reason: 'DELETE FROM account_roles in sneaky' },
    ]);
  });

  it('fails on an allowed member that forgets to delete the sessions', () => {
    const source = `export const r = {\n    grantRole: (id: string) => [sql\`INSERT INTO account_roles (person_id) VALUES (\${id})\`],\n};`;
    expect(roleWriterOffences([{ file: `src/${REPOSITORY}`, source }])).toEqual([
      { file: `src/${REPOSITORY}`, reason: "grantRole does not delete the account's sessions" },
    ]);
  });

  it('fails on the creating member when it does not insert the account itself', () => {
    const source = `export const r = {\n    createAccount: (id: string) => [sql\`INSERT INTO account_roles (person_id) VALUES (\${id})\`],\n};`;
    expect(roleWriterOffences([{ file: `src/${REPOSITORY}`, source }])).toEqual([
      {
        file: `src/${REPOSITORY}`,
        reason: 'createAccount writes roles of an account it does not create',
      },
    ]);
  });

  it('does not accept a sessions DELETE that appears only in a comment', () => {
    const source = `export const r = {\n    // DELETE FROM sessions WHERE person_id = ?\n    grantRole: (id: string) => [sql\`INSERT INTO account_roles (person_id) VALUES (\${id})\`],\n};`;
    expect(roleWriterOffences([{ file: `src/${REPOSITORY}`, source }])).toEqual([
      { file: `src/${REPOSITORY}`, reason: "grantRole does not delete the account's sessions" },
    ]);
  });

  it('accepts an allowed member that deletes the sessions in the same member', () => {
    const source = `export const r = {\n    grantRole: (id: string) => [\n      sql\`INSERT INTO account_roles (person_id) VALUES (\${id})\`,\n      sql\`DELETE FROM sessions WHERE person_id = \${id}\`,\n    ],\n};`;
    expect(roleWriterOffences([{ file: `src/${REPOSITORY}`, source }])).toEqual([]);
  });

  it('fails on an UPDATE of account_roles', () => {
    expect(
      roleWriterOffences([
        { file: 'src/modules/x/y.ts', source: `sql\`UPDATE account_roles SET role = \${r}\`` },
      ]),
    ).toHaveLength(1);
  });
});
