// Synthetic accounts for the web app's end-to-end tests (T0.7 plan P4.2, R2, S1, S2). The seed
// writes people, accounts and roles only: never a session, an MFA row or anything else that would
// skip a step of signing in, so every test signs in through the real API. It runs only against a
// local database in a folder the caller names, and never against a remote one.
import { randomDigits, randomId } from '../../src/platform/crypto/tokens.ts';
import { type SqlStatement, sql } from '../../src/platform/db/sql.ts';
import { type Gender, generateTemporaryPassword, renderStatement } from './bootstrap.ts';

export type Role = 'admin' | 'teacher' | 'parent' | 'student';

/** The tables a seed may write (S1). */
export const SEED_TABLES = ['people', 'accounts', 'account_roles'] as const;

export interface SeedAccount {
  /** How the tests refer to the account. */
  readonly key: string;
  /** Obviously synthetic (D-036): «حساب تجريبي» and a number. */
  readonly name: string;
  readonly gender: Gender;
  readonly roles: readonly Role[];
  readonly mustChangePassword: boolean;
}

const account = (
  key: string,
  number: number,
  roles: readonly Role[],
  mustChangePassword = false,
): SeedAccount => ({
  key,
  name: `حساب تجريبي ${number}`,
  gender: number % 2 === 0 ? 'female' : 'male',
  roles,
  mustChangePassword,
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
  ]);
}

/** Refuses any statement that is not a plain insert into a seed table (S1). */
export function assertSeedOnly(statements: readonly SqlStatement[]): void {
  const allowed = new RegExp(`^INSERT INTO (${SEED_TABLES.join('|')}) \\(`);
  for (const statement of statements) {
    const text = statement.text.trim();
    if (!allowed.test(text) || text.includes(';')) {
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
