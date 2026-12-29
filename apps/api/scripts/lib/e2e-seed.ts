// Synthetic accounts for the web app's end-to-end tests (T0.7 plan P4.2, R2, S1, S2). The seed
// writes people, accounts and roles, and for the admins marked so the first-enrolment MFA grant the
// bootstrap writes (T0.7b, D-103 P-5): never a session, an enrolled factor or anything else that
// would skip a step of signing in, so every test signs in through the real API. It runs only against a
// local database in a folder the caller names, and never against a remote one.
import { randomDigits, randomId } from '../../src/platform/crypto/tokens.ts';
import { type SqlStatement, sql } from '../../src/platform/db/sql.ts';
import {
  type Gender,
  generateTemporaryPassword,
  mfaGrantStatement,
  renderStatement,
} from './bootstrap.ts';

export type Role = 'admin' | 'teacher' | 'parent' | 'student';

/** The tables a seed may write (S1). */
export const SEED_TABLES = ['people', 'accounts', 'account_roles', 'mfa_state'] as const;

export interface SeedAccount {
  /** How the tests refer to the account. */
  readonly key: string;
  /** Obviously synthetic (D-036): «حساب تجريبي» and a number. */
  readonly name: string;
  readonly gender: Gender;
  readonly roles: readonly Role[];
  readonly mustChangePassword: boolean;
  /** An admin given the first-enrolment MFA grant, as the bootstrap gives it (D-103 P-5). */
  readonly mfaGrant: boolean;
}

const account = (
  key: string,
  number: number,
  roles: readonly Role[],
  mustChangePassword = false,
  mfaGrant = false,
): SeedAccount => ({
  key,
  name: `حساب تجريبي ${number}`,
  gender: number % 2 === 0 ? 'female' : 'male',
  roles,
  mustChangePassword,
  mfaGrant,
});

/**
 * One account per flow that changes state, so no test depends on another's order: signing out,
 * the forced password change, the restored page and the second tab each get their own.
 */
export const E2E_ACCOUNTS: readonly SeedAccount[] = [
  account('student', 1, ['student']),
  account('parent', 2, ['parent']),
  account('teacher', 3, ['teacher']),
  account('admin', 4, ['admin']),
  account('parentTeacher', 5, ['parent', 'teacher']),
  account('forcedChange', 6, ['parent'], true),
  account('signOut', 7, ['parent']),
  account('restored', 8, ['parent']),
  account('twoTabs', 9, ['parent', 'teacher']),
  account('isolation', 10, ['parent']),
  // Admins with the MFA grant and a password change owed, as the bootstrap leaves the first admin;
  // `admin` above has no grant, so its login is refused with mfa_grant_required (T0.7b).
  account('mfaA', 11, ['admin'], true, true),
  account('mfaB', 12, ['admin'], true, true),
  // The CSP run's admin (csp.spec.ts runs before mfa.spec.ts and must not enrol mfaA or mfaB).
  account('mfaC', 13, ['admin'], true, true),
  // The admin who adds people (people-add.spec.ts), with a second role to switch to.
  account('mfaD', 14, ['admin', 'teacher'], true, true),
];

export interface SeedRow {
  readonly account: SeedAccount;
  readonly personId: string;
  readonly loginCode: string;
  readonly passwordHash: string;
}

/** Plain inserts of each account: the person, the account and its roles. */
export function buildSeedStatements(rows: readonly SeedRow[], now: number): SqlStatement[] {
  return rows.flatMap(({ account: seed, personId, loginCode, passwordHash }) => [
    sql`INSERT INTO people (id, full_name, gender, status, created_at, updated_at)
        VALUES (${personId}, ${seed.name}, ${seed.gender}, 'active', ${now}, ${now})`,
    sql`INSERT INTO accounts (person_id, login_code, password_hash, must_change_password, status, created_at, updated_at)
        VALUES (${personId}, ${loginCode}, ${passwordHash}, ${seed.mustChangePassword ? 1 : 0}, 'active', ${now}, ${now})`,
    ...seed.roles.map(
      (role) => sql`INSERT INTO account_roles (person_id, role) VALUES (${personId}, ${role})`,
    ),
    ...(seed.mfaGrant ? [mfaGrantStatement(personId, now)] : []),
  ]);
}

// The grant's exact text: the seed may write `mfa_state` only as the bootstrap does (D-103 P-5).
const GRANT_TEXT = mfaGrantStatement('x', 0).text.trim();

/**
 * Refuses any statement that is not an insert into a seed table (S1). `mfa_state` takes only the
 * bootstrap's first-enrolment grant, so no seed can write an enrolled factor or another phase.
 */
export function assertSeedOnly(statements: readonly SqlStatement[]): void {
  const allowed = new RegExp(`^INSERT INTO (${SEED_TABLES.join('|')}) \\(`);
  for (const statement of statements) {
    const text = statement.text.trim();
    const foreignMfaWrite = text.startsWith('INSERT INTO mfa_state ') && text !== GRANT_TEXT;
    if (!allowed.test(text) || text.includes(';') || foreignMfaWrite) {
      throw new Error(`the e2e seed may only insert into ${SEED_TABLES.join(', ')}`);
    }
  }
}

export function renderSeedSql(statements: readonly SqlStatement[]): string {
  assertSeedOnly(statements);
  return `${statements.map(renderStatement).join('\n')}\n`;
}

export interface Credential {
  readonly loginCode: string;
  readonly password: string;
  readonly roles: readonly Role[];
  readonly mustChangePassword: boolean;
}

export interface Seed {
  readonly rows: SeedRow[];
  /** Keyed by account key; written only to the run's private temporary folder. */
  readonly credentials: Record<string, Credential>;
}

/** Fresh IDs, distinct login codes and random passwords, hashed by the API's own hasher. */
export async function makeSeed(
  accounts: readonly SeedAccount[],
  hash: (password: string) => Promise<string>,
): Promise<Seed> {
  const codes = new Set<string>();
  const rows: SeedRow[] = [];
  const credentials: Record<string, Credential> = {};
  for (const seed of accounts) {
    let loginCode = randomDigits(8);
    while (codes.has(loginCode)) loginCode = randomDigits(8);
    codes.add(loginCode);
    const password = generateTemporaryPassword();
    rows.push({
      account: seed,
      personId: randomId(),
      loginCode,
      passwordHash: await hash(password),
    });
    credentials[seed.key] = {
      loginCode,
      password,
      roles: seed.roles,
      mustChangePassword: seed.mustChangePassword,
    };
  }
  return { rows, credentials };
}

/**
 * Wrangler's arguments for a D1 command on the local database in `persistTo`. A missing folder, or
 * any argument that would reach a remote database, is refused (R2).
 */
export function localD1Args(persistTo: string, args: readonly string[]): string[] {
  if (persistTo.trim() === '') throw new Error('the e2e seed needs --persist-to');
  if (args.some((arg) => arg === '--remote' || arg === '--preview' || arg.startsWith('--env'))) {
    throw new Error('the e2e seed only runs against the local database');
  }
  return [...args, '--local', '--persist-to', persistTo];
}

/**
 * The environment a local wrangler run gets: the caller's, without any Cloudflare account,
 * token or environment setting (wrangler reads CLOUDFLARE_ENV like --env), so a shell set up for a
 * deploy cannot point the end-to-end run at a real account's configuration.
 */
export function localEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => !/^(CLOUDFLARE_|CF_)/i.test(name)),
  );
}
