// Creates the first admin account (T0.5a; the center has no other way to get one). It builds guarded
// SQL through the `sql` tag and runs it on the local database, or on a deployed one with `--remote`
// (D-106). Every insert is guarded by "no admin exists", so running it twice never creates a second
// admin, and nothing is reported as created until the stored state is confirmed. Maintenance
// tooling, not request code.
import type { createPasswordHasher } from '../../src/platform/crypto/password-hasher.ts';
import { randomDigits, randomId } from '../../src/platform/crypto/tokens.ts';
import { type SqlStatement, sql } from '../../src/platform/db/sql.ts';
import { generateTemporaryPassword, renderStatement } from './local-d1.ts';
import { applyAndConfirm, type MaintenanceDb } from './maintenance-db.ts';

export {
  firstValue,
  generateTemporaryPassword,
  renderLiteral,
  renderStatement,
  type WranglerTarget,
} from './local-d1.ts';

export const NAME_MAX_CODE_POINTS = 100;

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
 * maintenance commands and the local end-to-end seed write that phase, both through
 * `mfaGrantStatement`; no API path can (a source scan proves it).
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
    mfaGrantStatement(input.personId, input.now),
  ];
}

/**
 * The first-enrolment MFA grant (T0.5b, design R5 S1): an `mfa_state` row in phase
 * `awaiting_first_enrolment`, written only for an admin whose password change is still owed and who
 * has no MFA state yet. The bootstrap and the local end-to-end seed (T0.7b, D-103) both use it.
 */
export function mfaGrantStatement(personId: string, now: number): SqlStatement {
  return sql`INSERT INTO mfa_state (person_id, phase, activated_at, consecutive_failures, delay_until,
                           window_started_at, window_failures, alerted_at, updated_at)
        SELECT ${personId}, 'awaiting_first_enrolment', NULL, 0, 0, ${now}, 0, NULL, ${now}
        WHERE EXISTS (SELECT 1 FROM account_roles WHERE person_id = ${personId} AND role = 'admin')
          AND EXISTS (SELECT 1 FROM accounts
                      WHERE person_id = ${personId} AND must_change_password = 1)
          AND NOT EXISTS (SELECT 1 FROM mfa_state WHERE person_id = ${personId})`;
}

export function renderBootstrapSql(input: BootstrapInput): string {
  return `${buildBootstrapStatements(input).map(renderStatement).join('\n')}\n`;
}

export type BootstrapResult =
  | { readonly outcome: 'admin_exists' }
  | {
      readonly outcome: 'created';
      readonly requestId: string;
      readonly loginCode: string;
      readonly password: string;
    }
  /**
   * The stored state could not be confirmed, so an admin may or may not exist. The login code lets
   * break-glass repair one; the person ID (which names no one) finds a leftover row.
   */
  | {
      readonly outcome: 'uncertain';
      readonly requestId: string;
      readonly loginCode: string;
      readonly personId: string;
      /** Why the request failed, when it did; safe to show. */
      readonly problem?: string;
    };

export interface BootstrapRequest {
  readonly db: MaintenanceDb;
  readonly name: string;
  readonly gender: Gender;
  /** Builds the password hasher (Node's wasm build in the CLI; replaceable in tests). */
  readonly makeHasher: () => Promise<ReturnType<typeof createPasswordHasher>>;
  /**
   * Called before anything is written: if the command dies after the commit, these two values are
   * the only way back to the admin it created.
   */
  readonly announce: (values: { readonly loginCode: string; readonly personId: string }) => void;
  /** Waits between confirming reads; replaceable in tests. */
  readonly sleep?: (ms: number) => Promise<void>;
}

/** Everything the new admin's first sign-in needs, read back in one row. */
const confirmation = (input: BootstrapInput): SqlStatement =>
  sql`SELECT a.password_hash AS hash, a.login_code AS loginCode,
        a.must_change_password AS mustChange, a.status AS status,
        (SELECT count(*) FROM account_roles WHERE person_id = a.person_id AND role = 'admin') AS adminRole,
        (SELECT count(*) FROM audit_log
          WHERE subject_id = a.person_id AND action = 'account.created'
            AND request_id = ${input.requestId}) AS audited,
        (SELECT phase FROM mfa_state WHERE person_id = a.person_id) AS phase
      FROM accounts a WHERE a.person_id = ${input.personId}`;

/** Creates the first admin unless one exists. The password is returned, never stored or logged. */
export async function bootstrapAdmin(request: BootstrapRequest): Promise<BootstrapResult> {
  const name = validateName(request.name);
  const [admins] = await request.db.query(
    sql`SELECT count(*) AS n FROM account_roles WHERE role = 'admin'`,
  );
  if (admins?.['n'] !== 0) return { outcome: 'admin_exists' };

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
  request.announce({ loginCode, personId: input.personId });
  const { confirmed, problem } = await applyAndConfirm(
    request.db,
    buildBootstrapStatements(input),
    confirmation(input),
    async (row) =>
      row['loginCode'] === loginCode &&
      row['mustChange'] === 1 &&
      row['status'] === 'active' &&
      row['adminRole'] === 1 &&
      row['audited'] === 1 &&
      row['phase'] === 'awaiting_first_enrolment' &&
      typeof row['hash'] === 'string' &&
      (await hasher.verify(row['hash'], password)),
    request.sleep,
  );
  const { requestId, personId } = input;
  return confirmed
    ? { outcome: 'created', requestId, loginCode, password }
    : {
        outcome: 'uncertain',
        requestId,
        loginCode,
        personId,
        ...(problem === undefined ? {} : { problem }),
      };
}
