// Creates the first admin account (T0.5a; the center has no other way to get one). It builds guarded
// SQL through the `sql` tag, renders the bound values as escaped literals, and runs it with
// `wrangler d1 execute` from a private temporary file. Every insert is guarded by "no admin
// exists", so running it twice never creates a second admin. Maintenance tooling, not request code.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { createPasswordHasher } from '../../src/platform/crypto/password-hasher.ts';
import { randomDigits, randomId } from '../../src/platform/crypto/tokens.ts';
import { type SqlStatement, type SqlValue, sql } from '../../src/platform/db/sql.ts';

export const NAME_MAX_CODE_POINTS = 100;
const PASSWORD_ALPHABET = [
  'ABCDEFGHJKLMNPQRSTUVWXYZ',
  'abcdefghijkmnopqrstuvwxyz',
  '23456789',
].join('');
const PASSWORD_LENGTH = 16;

export type Gender = 'male' | 'female';

/** A trimmed, well-formed name of 1 to 100 code points with no control characters. */
export function validateName(raw: string): string {
  const name = raw.trim().normalize('NFC');
  const length = [...name].length;
  if (length === 0 || length > NAME_MAX_CODE_POINTS) {
    throw new RangeError(`The name must be 1 to ${NAME_MAX_CODE_POINTS} characters.`);
  }
  if (!name.isWellFormed() || /\p{Cc}|\p{Cf}|\p{Zl}|\p{Zp}/u.test(name)) {
    throw new RangeError('The name contains characters that are not allowed.');
  }
  return name;
}

export function parseGender(raw: string): Gender {
  const value = raw.trim().toLowerCase();
  if (value === 'male' || value === 'female') return value;
  throw new RangeError('The gender must be "male" or "female".');
}

/** 16 characters from an alphabet of 56 without look-alikes, by rejection sampling on bytes. */
export function generateTemporaryPassword(): string {
  const limit = 256 - (256 % PASSWORD_ALPHABET.length);
  let password = '';
  while (password.length < PASSWORD_LENGTH) {
    for (const byte of crypto.getRandomValues(new Uint8Array(PASSWORD_LENGTH * 2))) {
      if (byte < limit && password.length < PASSWORD_LENGTH) {
        password += PASSWORD_ALPHABET[byte % PASSWORD_ALPHABET.length];
      }
    }
  }
  return password;
}

/** An SQL literal for a bound value. Strings are quoted with doubled quotes; control characters are refused. */
export function renderLiteral(value: SqlValue): string {
  if (value === null) return 'NULL';
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new RangeError('Only integers are rendered.');
    return String(value);
  }
  if (typeof value !== 'string') throw new TypeError('Only text, integers and NULL are rendered.');
  if (/\p{Cc}/u.test(value) || !value.isWellFormed()) {
    throw new RangeError('A control character cannot be rendered into SQL.');
  }
  return `'${value.replaceAll("'", "''")}'`;
}

/** Inlines a statement's parameters. The statements here contain no `?` other than placeholders. */
export function renderStatement(statement: SqlStatement): string {
  let index = 0;
  const text = statement.text.replaceAll('?', () => {
    if (index >= statement.params.length) throw new Error('Fewer values than placeholders.');
    return renderLiteral(statement.params[index++] as SqlValue);
  });
  if (index !== statement.params.length) throw new Error('More values than placeholders.');
  return `${text};`;
}

export interface BootstrapInput {
  readonly personId: string;
  readonly name: string;
  readonly gender: Gender;
  readonly loginCode: string;
  readonly passwordHash: string;
  readonly now: number;
  /** The trace ID of this maintenance run, recorded on the audit entry (32 lowercase hex). */
  readonly requestId: string;
}

/**
 * The account.created audit entry's details, as the audit module's schema defines them. Scripts may
 * not import modules (D-084), so the JSON is written here; `bootstrap.test.ts` parses the stored row
 * with the audit module's own schema, so the two cannot drift apart unnoticed.
 */
const ACCOUNT_CREATED_DETAILS = '{"roles":["admin"],"mustChangePassword":true}';

/**
 * The five guarded inserts: a person, their account (password change forced), the admin role, the
 * audit entry that records the creation (actor NULL: maintenance) and the MFA grant. The entry
 * commits with the rest and is guarded by "the admin role exists and no creation entry exists for
 * this person", so running the file twice, even without one transaction, never writes a second entry.
 *
 * The MFA grant (T0.5b, design R5 S1) is an `mfa_state` row in phase `awaiting_first_enrolment`: with
 * the forced password change, it is what lets this admin's first login enrol both factors. Only the
 * maintenance commands write that phase; no API path can (a source scan proves it).
 */
export function buildBootstrapStatements(input: BootstrapInput): SqlStatement[] {
  // One condition shared by all three inserts: no admin yet, and the login code was never issued.
  const allowed = sql`NOT EXISTS (SELECT 1 FROM account_roles WHERE role = 'admin')
          AND NOT EXISTS (SELECT 1 FROM retired_login_codes WHERE code = ${input.loginCode})`;
  return [
    sql`INSERT INTO people (id, full_name, gender, status, created_at, updated_at)
        SELECT ${input.personId}, ${input.name}, ${input.gender}, 'active', ${input.now}, ${input.now}
        WHERE ${allowed}
          AND NOT EXISTS (SELECT 1 FROM accounts WHERE login_code = ${input.loginCode})`,
    sql`INSERT INTO accounts (person_id, login_code, password_hash, must_change_password, status, created_at, updated_at)
        SELECT ${input.personId}, ${input.loginCode}, ${input.passwordHash}, 1, 'active', ${input.now}, ${input.now}
        WHERE ${allowed}
          AND EXISTS (SELECT 1 FROM people WHERE id = ${input.personId})`,
    sql`INSERT INTO account_roles (person_id, role)
        SELECT ${input.personId}, 'admin'
        WHERE ${allowed}
          AND EXISTS (SELECT 1 FROM accounts WHERE person_id = ${input.personId})`,
    sql`INSERT INTO audit_log (occurred_at, actor_id, action, subject_type, subject_id, request_id, details)
        SELECT ${input.now}, NULL, 'account.created', 'person', ${input.personId}, ${input.requestId}, ${ACCOUNT_CREATED_DETAILS}
        WHERE EXISTS (SELECT 1 FROM account_roles WHERE person_id = ${input.personId} AND role = 'admin')
          AND NOT EXISTS (SELECT 1 FROM audit_log
                          WHERE action = 'account.created' AND subject_id = ${input.personId})`,
    sql`INSERT INTO mfa_state (person_id, phase, activated_at, consecutive_failures, delay_until,
                           window_started_at, window_failures, alerted_at, updated_at)
        SELECT ${input.personId}, 'awaiting_first_enrolment', NULL, 0, 0, ${input.now}, 0, NULL, ${input.now}
        WHERE EXISTS (SELECT 1 FROM account_roles WHERE person_id = ${input.personId} AND role = 'admin')
          AND EXISTS (SELECT 1 FROM accounts
                      WHERE person_id = ${input.personId} AND must_change_password = 1)
          AND NOT EXISTS (SELECT 1 FROM mfa_state WHERE person_id = ${input.personId})`,
  ];
}

export function renderBootstrapSql(input: BootstrapInput): string {
  return `${buildBootstrapStatements(input).map(renderStatement).join('\n')}\n`;
}

export interface WranglerTarget {
  /** The folder holding wrangler's config (apps/api). */
  readonly cwd: string;
  /** `--persist-to` for the local state, or undefined for wrangler's default. */
  readonly persistTo?: string | undefined;
}

const wranglerBin = join(
  dirname(createRequire(import.meta.url).resolve('wrangler')),
  '..',
  'bin',
  'wrangler.js',
);

function wrangler(target: WranglerTarget, args: readonly string[]): string {
  const persist = target.persistTo === undefined ? [] : ['--persist-to', target.persistTo];
  return execFileSync(
    process.execPath,
    [wranglerBin, 'd1', 'execute', 'DB', '--local', ...persist, '--json', ...args],
    {
      cwd: target.cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: 'true' },
    },
  );
}

/** The first column of the first row of a `--json` result. */
export function firstValue(output: string): unknown {
  const parsed: unknown = JSON.parse(output.slice(output.indexOf('[')));
  const first = Array.isArray(parsed)
    ? (parsed[0] as { results?: unknown[] } | undefined)
    : undefined;
  const row = first?.results?.[0];
  return typeof row === 'object' && row !== null ? Object.values(row)[0] : undefined;
}

export type BootstrapResult =
  | { readonly created: false }
  | { readonly created: true; readonly loginCode: string; readonly password: string };

export interface BootstrapRequest extends WranglerTarget {
  readonly name: string;
  readonly gender: Gender;
  /** Builds the password hasher (Node's wasm build in the CLI; replaceable in tests). */
  readonly makeHasher: () => Promise<ReturnType<typeof createPasswordHasher>>;
}

/** Creates the first admin unless one exists. The password is returned, never stored or logged. */
export async function bootstrapAdmin(request: BootstrapRequest): Promise<BootstrapResult> {
  const name = validateName(request.name);
  const adminCount = (): unknown =>
    firstValue(
      wrangler(request, [
        '--command',
        "SELECT count(*) AS n FROM account_roles WHERE role = 'admin'",
      ]),
    );
  if (adminCount() !== 0) return { created: false };

  const hasher = await request.makeHasher();
  const password = generateTemporaryPassword();
  const loginCode = randomDigits(8);
  const input: BootstrapInput = {
    personId: randomId(),
    name,
    gender: request.gender,
    loginCode,
    passwordHash: await hasher.hash(password),
    now: Date.now(),
    requestId: randomId(),
  };

  const folder = mkdtempSync(join(tmpdir(), 'dar-alwaqar-bootstrap-'));
  try {
    const file = join(folder, 'bootstrap.sql');
    writeFileSync(file, renderBootstrapSql(input), { mode: 0o600 });
    wrangler(request, ['--file', file]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  const confirmed = firstValue(
    wrangler(request, [
      '--command',
      renderStatement(
        sql`SELECT count(*) AS n FROM accounts WHERE login_code = ${loginCode}`,
      ).slice(0, -1),
    ]),
  );
  if (confirmed !== 1) throw new Error('The admin account was not created; nothing was printed.');
  return { created: true, loginCode, password };
}
