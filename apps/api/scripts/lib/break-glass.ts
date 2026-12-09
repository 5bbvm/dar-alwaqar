// Break-glass for a locked-out admin (D-039.3, design §1.7, D-097): the account holder, having checked
// the admin's identity face to face, resets their password to a temporary one and their MFA to first
// enrolment. Maintenance tooling on the LOCAL database only (D-084; remote use is a T0.8 decision).
//
// The statements are guarded so that every prefix is safe, even where a file is not applied as one
// transaction (wrangler's local `--file` is one batch; the T0.8 remote path may not be):
// - nothing changes without this run's audit entry, which is written first;
// - the old factors go only once the password is this run's new hash, so no prefix leaves "old
//   password and no factors", and the enrolment phase is written last, only once no factor remains,
//   so the old password never reaches the enrolment path;
// - sessions and sign-in steps end first and again last, so one that interleaved does not survive;
// - every statement is inert ten minutes after the run was built, so a replayed file does nothing.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { createPasswordHasher } from '../../src/platform/crypto/password-hasher.ts';
import { randomId } from '../../src/platform/crypto/tokens.ts';
import { type SqlStatement, sql } from '../../src/platform/db/sql.ts';
import {
  type Exec,
  generateTemporaryPassword,
  renderStatement,
  resultRows,
  runLocalD1,
  type WranglerTarget,
} from './local-d1.ts';

/** How long a built file stays applicable (finding: a replayed file must be inert). */
export const BREAK_GLASS_VALID_MS = 10 * 60_000;

/**
 * The `mfa.break_glass` entry's details, as the audit module registers them. Scripts may not import
 * modules (D-084); `break-glass.test.ts` parses the stored row with the module's schema.
 */
const BREAK_GLASS_DETAILS = '{"origin":"maintenance"}';

const LOGIN_CODE = /^[0-9]{8}$/;
const HEX_ID = /^[0-9a-f]{32}$/;

/** The login code as typed, validated as exactly 8 ASCII digits (surrounding spaces removed). */
export function parseLoginCode(raw: string): string {
  const code = raw.trim();
  if (!LOGIN_CODE.test(code)) throw new RangeError('A login code is exactly 8 digits.');
  return code;
}

/** Whether the operator typed exactly `RESET <login code>` (only the line ending is removed). */
export function confirms(raw: string, loginCode: string): boolean {
  return raw.replace(/\r?\n$/, '') === `RESET ${loginCode}`;
}

/**
 * A stored name made safe to show on a terminal: control, format, surrogate, private-use and
 * unassigned characters, line and paragraph separators, and every space other than U+0020 (an
 * escape sequence, a bidirectional override, a look-alike space) are shown as `\u{…}`, so the name
 * cannot hide or disguise itself. `altered` says whether anything was escaped. Residual (D-097):
 * invisible letters and combining marks are shown as they are, since escaping them would break
 * Arabic diacritics.
 */
export function displayName(name: string): { text: string; altered: boolean } {
  let altered = false;
  const text = name.replaceAll(
    /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}]|(?! )\p{Zs}/gu,
    (char) => {
      altered = true;
      return `\\u{${(char.codePointAt(0) ?? 0).toString(16)}}`;
    },
  );
  return { text, altered };
}

export interface BreakGlassInput {
  readonly personId: string;
  readonly passwordHash: string;
  readonly now: number;
  /** This run's trace ID, recorded on the audit entry and keying every later guard (32 hex). */
  readonly requestId: string;
}

/** The ten guarded statements, in their prefix-safe order (D-097). */
export function buildBreakGlassStatements(input: BreakGlassInput): SqlStatement[] {
  if (!HEX_ID.test(input.personId) || !HEX_ID.test(input.requestId)) {
    throw new RangeError('The person ID and request ID are 32 lowercase hex.');
  }
  const p = input.personId;
  const fresh = sql`CAST(strftime('%s', 'now') AS INTEGER) * 1000 <= ${input.now + BREAK_GLASS_VALID_MS}`;
  const targetOk = sql`EXISTS (SELECT 1 FROM accounts a
          JOIN account_roles r ON r.person_id = a.person_id AND r.role = 'admin'
          WHERE a.person_id = ${p} AND a.status = 'active')`;
  const audited = sql`EXISTS (SELECT 1 FROM audit_log
          WHERE subject_id = ${p} AND action = 'mfa.break_glass' AND request_id = ${input.requestId})`;
  const rotated = sql`EXISTS (SELECT 1 FROM accounts
          WHERE person_id = ${p} AND password_hash = ${input.passwordHash} AND must_change_password = 1)`;
  // No factor or code was created after this run was built: a re-enrolment (completed or staged)
  // happens only after the run, so a replay never removes it or the sessions it opened, even before
  // the forced password change (activation does not touch `accounts`).
  const notReenrolled = sql`NOT EXISTS (SELECT 1 FROM mfa_passkeys WHERE person_id = ${p} AND created_at > ${input.now})
          AND NOT EXISTS (SELECT 1 FROM mfa_totp WHERE person_id = ${p} AND created_at > ${input.now})
          AND NOT EXISTS (SELECT 1 FROM mfa_codes WHERE person_id = ${p} AND created_at > ${input.now})`;
  // The account has not changed and nothing was enrolled since this run was built (statement 4
  // writes exactly `now`).
  const untouched = sql`NOT EXISTS (SELECT 1 FROM accounts
          WHERE person_id = ${p} AND updated_at > ${input.now})
          AND ${notReenrolled}`;
  const after = sql`${fresh} AND ${audited} AND ${rotated} AND ${notReenrolled}`;
  const noFactor = sql`NOT EXISTS (SELECT 1 FROM mfa_passkeys WHERE person_id = ${p})
          AND NOT EXISTS (SELECT 1 FROM mfa_totp WHERE person_id = ${p})
          AND NOT EXISTS (SELECT 1 FROM mfa_codes WHERE person_id = ${p})`;
  return [
    // 1. The audit entry first: every later statement requires it.
    sql`INSERT INTO audit_log (occurred_at, actor_id, action, subject_type, subject_id, request_id, details)
        SELECT ${input.now}, NULL, 'mfa.break_glass', 'person', ${p}, ${input.requestId}, ${BREAK_GLASS_DETAILS}
        WHERE ${fresh} AND ${targetOk} AND NOT ${audited}`,
    // 2–3. End every session and sign-in step before the password changes (2–4 are single-shot:
    //      once the account changed after this run was built, a replay leaves it alone).
    sql`DELETE FROM sessions WHERE person_id = ${p} AND ${fresh} AND ${audited} AND ${untouched}`,
    sql`DELETE FROM mfa_pending WHERE person_id = ${p} AND ${fresh} AND ${audited} AND ${untouched}`,
    // 4. The temporary password, which must be changed at the next sign-in. After a later change
    //    (the admin chose a new password) a replay leaves it, and 5–10 then stop on `rotated`.
    sql`UPDATE accounts SET password_hash = ${input.passwordHash}, must_change_password = 1,
                            updated_at = ${input.now}
        WHERE person_id = ${p} AND ${fresh} AND ${audited} AND ${targetOk} AND ${untouched}`,
    // 5–7. The factors and both kinds of code, only once the password is this run's.
    sql`DELETE FROM mfa_passkeys WHERE person_id = ${p} AND ${after}`,
    sql`DELETE FROM mfa_totp WHERE person_id = ${p} AND ${after}`,
    sql`DELETE FROM mfa_codes WHERE person_id = ${p} AND ${after}`,
    // 8. First enrolment, last and only with no factor left. The delay is cleared and the alert
    //    window kept, as a peer reset does (D-096); the row is created when absent (D-094).
    sql`INSERT INTO mfa_state (person_id, phase, activated_at, consecutive_failures, delay_until,
                           window_started_at, window_failures, alerted_at, updated_at)
        SELECT ${p}, 'awaiting_first_enrolment', NULL, 0, 0, ${input.now}, 0, NULL, ${input.now}
        WHERE ${after} AND ${noFactor}
        ON CONFLICT (person_id) DO UPDATE SET phase = 'awaiting_first_enrolment', activated_at = NULL,
          consecutive_failures = 0, delay_until = 0, updated_at = excluded.updated_at`,
    // 9–10. Again, for a session or step that a sign-in with the old password opened meanwhile.
    sql`DELETE FROM sessions WHERE person_id = ${p} AND ${after}`,
    sql`DELETE FROM mfa_pending WHERE person_id = ${p} AND ${after}`,
  ];
}

export function renderBreakGlassSql(input: BreakGlassInput): string {
  return `${buildBreakGlassStatements(input).map(renderStatement).join('\n')}\n`;
}

/** The target as the command sees it before asking for confirmation. */
export interface BreakGlassTarget {
  readonly personId: string;
  readonly name: string;
}

export interface BreakGlassDeps extends WranglerTarget {
  /** Builds the password hasher (Node's wasm build in the CLI; replaceable in tests). */
  readonly makeHasher: () => Promise<ReturnType<typeof createPasswordHasher>>;
  readonly exec?: Exec | undefined;
}

const text = (row: Record<string, unknown>, key: string): string => {
  const value = row[key];
  if (typeof value !== 'string') throw new Error(`Unexpected ${key} in the database output.`);
  return value;
};
const integer = (row: Record<string, unknown>, key: string): number => {
  const value = row[key];
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new Error(`Unexpected ${key} in the database output.`);
  }
  return value;
};
const onlyRow = (output: string): Record<string, unknown> | null => {
  const rows = resultRows(output);
  if (rows.length > 1) throw new Error('More than one row where one was expected.');
  const row = rows[0];
  return typeof row === 'object' && row !== null ? (row as Record<string, unknown>) : null;
};

/** The active admin holding this login code, or null (unknown, not an admin, or disabled alike). */
export function findTarget(deps: BreakGlassDeps, loginCode: string): BreakGlassTarget | null {
  const query = sql`SELECT a.person_id AS personId, p.full_name AS name
      FROM accounts a JOIN people p ON p.id = a.person_id
      WHERE a.login_code = ${parseLoginCode(loginCode)} AND a.status = 'active'
        AND EXISTS (SELECT 1 FROM account_roles r WHERE r.person_id = a.person_id AND r.role = 'admin')`;
  const row = onlyRow(
    runLocalD1(deps, ['--command', renderStatement(query).slice(0, -1)], deps.exec),
  );
  if (row === null) return null;
  const personId = text(row, 'personId');
  if (!HEX_ID.test(personId)) throw new Error('Unexpected person ID in the database output.');
  return { personId, name: text(row, 'name') };
}

export type BreakGlassResult =
  | { readonly applied: true; readonly password: string }
  | { readonly applied: false };

/**
 * Resets the target's password and MFA. The temporary password is returned only once the stored
 * state is confirmed: this run's audit entry, a hash that verifies against it, the forced change,
 * first enrolment, and no factor, code, session or step left. Never stored in the clear, never on
 * argv, never logged.
 */
export async function breakGlass(
  deps: BreakGlassDeps,
  target: BreakGlassTarget,
): Promise<BreakGlassResult> {
  const hasher = await deps.makeHasher();
  const password = generateTemporaryPassword();
  const input: BreakGlassInput = {
    personId: target.personId,
    passwordHash: await hasher.hash(password),
    now: Date.now(),
    requestId: randomId(),
  };
  const folder = mkdtempSync(join(tmpdir(), 'dar-alwaqar-break-glass-'));
  try {
    const file = join(folder, 'break-glass.sql');
    // 0600 on POSIX; on Windows the per-user temporary folder's permissions keep it private.
    writeFileSync(file, renderBreakGlassSql(input), { mode: 0o600 });
    runLocalD1(deps, ['--file', file], deps.exec);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }

  const p = target.personId;
  const check = sql`SELECT a.password_hash AS hash, a.must_change_password AS mustChange,
        (SELECT phase FROM mfa_state WHERE person_id = ${p}) AS phase,
        (SELECT count(*) FROM audit_log
          WHERE subject_id = ${p} AND action = 'mfa.break_glass' AND request_id = ${input.requestId}) AS audited,
        (SELECT count(*) FROM mfa_passkeys WHERE person_id = ${p})
          + (SELECT count(*) FROM mfa_totp WHERE person_id = ${p})
          + (SELECT count(*) FROM mfa_codes WHERE person_id = ${p})
          + (SELECT count(*) FROM sessions WHERE person_id = ${p})
          + (SELECT count(*) FROM mfa_pending WHERE person_id = ${p}) AS leftover
      FROM accounts a WHERE a.person_id = ${p}`;
  const row = onlyRow(
    runLocalD1(deps, ['--command', renderStatement(check).slice(0, -1)], deps.exec),
  );
  if (
    row === null ||
    integer(row, 'audited') !== 1 ||
    integer(row, 'mustChange') !== 1 ||
    row['phase'] !== 'awaiting_first_enrolment' ||
    integer(row, 'leftover') !== 0 ||
    !(await hasher.verify(text(row, 'hash'), password))
  ) {
    return { applied: false };
  }
  return { applied: true, password };
}
