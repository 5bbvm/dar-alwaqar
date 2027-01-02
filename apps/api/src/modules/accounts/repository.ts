// Persistence for the accounts module: accounts, roles, sessions and the login throttle. Statements
// that belong in a larger atomic batch are returned, not run (`commit` runs them in order).
import { ROLES, type Role } from '@dar-alwaqar/shared';
import { z } from 'zod';
import type { Database } from '../../platform/db/database.ts';
import { commitGuardedByAudit } from '../../platform/db/guard.ts';
import { type SqlStatement, sql } from '../../platform/db/sql.ts';
import { HOUSEKEEPING_LIMIT, THROTTLE } from './model.ts';

const RoleSchema = z.enum(ROLES);
const Flag = z.number().int().min(0).max(1);

/**
 * A statement for one of this module's batches. The second-factor port contributes these to the
 * login and password-change batches (T0.5b), so accounts never writes another module's tables.
 */
export type BatchStatement = SqlStatement;

/** A batch whose `guarded` statement inserts the new session only while its conditions still hold. */
export interface GuardedBatch {
  readonly statements: SqlStatement[];
  readonly guarded: SqlStatement;
}

/** A session row to insert; times are epoch milliseconds. */
export interface SessionRow {
  readonly idHash: string;
  readonly personId: string;
  readonly activeRole: Role;
  readonly createdAt: number;
  readonly lastSeenAt: number;
  readonly idleExpiresAt: number;
  readonly absoluteExpiresAt: number;
  readonly reauthAt: number | null;
  /** When the second factor was completed; carried through every rotation (T0.5b). */
  readonly mfaAt: number | null;
}

const StoredSessionSchema = z
  .object({
    idHash: z.string(),
    personId: z.string(),
    activeRole: RoleSchema,
    createdAt: z.number().int(),
    lastSeenAt: z.number().int(),
    idleExpiresAt: z.number().int(),
    absoluteExpiresAt: z.number().int(),
    reauthAt: z.number().int().nullable(),
    mfaAt: z.number().int().nullable(),
    mustChangePassword: Flag,
    temporaryPasswordExpiresAt: z.number().int().nullable(),
    accountStatus: z.enum(['active', 'disabled']),
    roles: z.string().nullable(),
  })
  .transform((row) => ({
    ...row,
    mustChangePassword: row.mustChangePassword === 1,
    roles: (row.roles ?? '')
      .split(',')
      .filter((role): role is Role => RoleSchema.safeParse(role).success)
      .sort(),
  }));
export type StoredSession = z.output<typeof StoredSessionSchema>;

const AccountRowSchema = z.object({
  personId: z.string(),
  loginCode: z.string(),
  passwordHash: z.string(),
  mustChangePassword: Flag,
  temporaryPasswordExpiresAt: z.number().int().nullable(),
  role: RoleSchema,
});

/** An active account with every role it holds. */
export interface StoredAccount {
  readonly personId: string;
  readonly loginCode: string;
  readonly passwordHash: string;
  readonly mustChangePassword: boolean;
  /** When the temporary password stops working; it counts only while the change is owed. */
  readonly temporaryPasswordExpiresAt: number | null;
  readonly roles: readonly Role[];
}

export type AccountStatus = 'active' | 'disabled';

const ManagedRowSchema = z.object({
  loginCode: z.string(),
  status: z.enum(['active', 'disabled']),
  version: z.number(),
  mustChange: z.number(),
  role: RoleSchema,
});

/** An account as an admin manages it, whatever its status. */
export interface ManagedAccount {
  readonly loginCode: string;
  readonly status: AccountStatus;
  readonly version: number;
  readonly awaitingFirstSignIn: boolean;
  readonly roles: readonly Role[];
}

const ListedRowSchema = z.object({
  personId: z.string(),
  status: z.enum(['active', 'disabled']),
  mustChange: z.number(),
});

/** An account as a list shows it. */
export interface ListedAccount {
  readonly personId: string;
  readonly status: AccountStatus;
  /** Active, and still owing the change of a temporary password: nobody has settled in it yet. */
  readonly awaitingFirstSignIn: boolean;
}

/** The outcome of charging an attempt against the throttle (see `chargeAttempt`). */
export interface Charge {
  readonly consecutiveFailures: number;
  readonly windowFailures: number;
  readonly windowStartedAt: number;
  readonly alertedAt: number | null;
}

const ChargeSchema = z.object({
  consecutiveFailures: z.number().int(),
  windowFailures: z.number().int(),
  windowStartedAt: z.number().int(),
  alertedAt: z.number().int().nullable(),
});

const DelaySchema = z.object({ delayUntil: z.number().int() });

const AdminIdRowSchema = z.object({ personId: z.string() });
const PersonOnly = z.object({ personId: z.string() });
const LoginCodeOnly = z.object({ loginCode: z.string() });
const Present = z.object({ present: z.literal(1) });

const SESSION_COLUMNS = sql`id_hash, person_id, active_role, created_at, last_seen_at, idle_expires_at, absolute_expires_at, reauth_at, mfa_at`;

function sessionValues(row: SessionRow): SqlStatement {
  return sql`${row.idHash}, ${row.personId}, ${row.activeRole}, ${row.createdAt}, ${row.lastSeenAt}, ${row.idleExpiresAt}, ${row.absoluteExpiresAt}, ${row.reauthAt}, ${row.mfaAt}`;
}

/**
 * A condition that holds while the caller is an active admin and the session they act with still
 * exists: part of every admin's write, so one revoked a moment earlier changes nothing.
 */
const liveAs = (callerId: string, callerSessionKey: string, role: Role): SqlStatement =>
  sql`(EXISTS (SELECT 1 FROM accounts c
               JOIN account_roles cr ON cr.person_id = c.person_id AND cr.role = ${role}
               WHERE c.person_id = ${callerId} AND c.status = 'active')
       AND EXISTS (SELECT 1 FROM sessions s
                   WHERE s.id_hash = ${callerSessionKey} AND s.person_id = ${callerId}))`;

export function createAccountsRepository(db: Database) {
  const otherActiveAdmin = (personId: string): SqlStatement =>
    sql`EXISTS (SELECT 1 FROM accounts a
                JOIN account_roles r ON r.person_id = a.person_id AND r.role = 'admin'
                WHERE a.status = 'active' AND a.person_id <> ${personId})`;
  const accountWhere = async (where: SqlStatement): Promise<StoredAccount | null> => {
    const rows = await db.all(
      sql`SELECT a.person_id AS personId, a.login_code AS loginCode, a.password_hash AS passwordHash,
                 a.must_change_password AS mustChangePassword,
                 a.temporary_password_expires_at AS temporaryPasswordExpiresAt, r.role AS role
          FROM accounts a JOIN account_roles r ON r.person_id = a.person_id
          WHERE a.status = 'active' AND ${where}`,
      AccountRowSchema,
    );
    const first = rows[0];
    if (first === undefined) return null;
    return {
      personId: first.personId,
      loginCode: first.loginCode,
      passwordHash: first.passwordHash,
      mustChangePassword: first.mustChangePassword === 1,
      temporaryPasswordExpiresAt: first.temporaryPasswordExpiresAt,
      roles: rows.map((row) => row.role).sort(),
    };
  };

  return {
    commit: (statements: readonly SqlStatement[]): Promise<readonly number[]> =>
      db.commit(statements),

    /** Runs the batch and says whether `guarded`, one of its statements, changed a row. */
    async commitGuarded(
      statements: readonly SqlStatement[],
      guarded: SqlStatement,
    ): Promise<boolean> {
      const changes = await db.commit(statements);
      return (changes[statements.indexOf(guarded)] ?? 0) > 0;
    },

    /**
     * The person IDs of the active accounts holding the admin role (T0.7b), through
     * the index on the role (the query plan is pinned in admins.test.ts).
     */
    activeAdminIds: async (): Promise<string[]> =>
      (
        await db.all(
          sql`SELECT a.person_id AS personId FROM accounts a
              JOIN account_roles r ON r.person_id = a.person_id AND r.role = 'admin'
              WHERE a.status = 'active'`,
          AdminIdRowSchema,
        )
      ).map((row) => row.personId),

    /** A condition: some active account holds the admin role (D-107). */
    activeAdminExists: (): SqlStatement =>
      sql`EXISTS (SELECT 1 FROM accounts a
                  JOIN account_roles r ON r.person_id = a.person_id AND r.role = 'admin'
                  WHERE a.status = 'active')`,

    /** An active admin besides this person. */
    otherActiveAdmin,

    /** The person is no active admin, or not the only one. */
    notTheLastAdmin: (personId: string): SqlStatement =>
      sql`(NOT EXISTS (SELECT 1 FROM accounts a
                       JOIN account_roles r ON r.person_id = a.person_id AND r.role = 'admin'
                       WHERE a.person_id = ${personId} AND a.status = 'active')
           OR ${otherActiveAdmin(personId)})`,

    /** The active account with this login code and its roles; an account with no role is unknown. */
    findByLoginCode: (code: string) => accountWhere(sql`a.login_code = ${code}`),

    findByPersonId: (personId: string) => accountWhere(sql`a.person_id = ${personId}`),

    async isLoginCodeTaken(code: string): Promise<boolean> {
      const row = await db.first(
        sql`SELECT 1 AS present FROM accounts WHERE login_code = ${code}
            UNION ALL SELECT 1 FROM retired_login_codes WHERE code = ${code} LIMIT 1`,
        Present,
      );
      return row !== null;
    },

    async isBlocked(key: string): Promise<boolean> {
      const row = await db.first(
        sql`SELECT 1 AS present FROM password_blocklist WHERE hash = ${key}`,
        Present,
      );
      return row !== null;
    },

    /** The account's login code whatever its status (erasure retires it), or null with no account. */
    async findLoginCode(personId: string): Promise<string | null> {
      const row = await db.first(
        sql`SELECT login_code AS loginCode FROM accounts WHERE person_id = ${personId}`,
        LoginCodeOnly,
      );
      return row === null ? null : row.loginCode;
    },

    // ---- Managing accounts (T1.3a, D-120) ----

    /** An account whatever its status, with every role it holds; null when there is none. */
    async findManaged(personId: string): Promise<ManagedAccount | null> {
      const rows = await db.all(
        sql`SELECT a.login_code AS loginCode, a.status AS status, a.version AS version,
                   a.must_change_password AS mustChange, r.role AS role
            FROM accounts a JOIN account_roles r ON r.person_id = a.person_id
            WHERE a.person_id = ${personId}`,
        ManagedRowSchema,
      );
      const first = rows[0];
      if (first === undefined) return null;
      return {
        loginCode: first.loginCode,
        status: first.status,
        version: first.version,
        awaitingFirstSignIn: first.status === 'active' && first.mustChange === 1,
        roles: rows.map((row) => row.role),
      };
    },

    /** Everyone holding a role, with the state a list shows (T1.3a). */
    async accountsWithRole(role: Role): Promise<ListedAccount[]> {
      const rows = await db.all(
        sql`SELECT a.person_id AS personId, a.status AS status, a.must_change_password AS mustChange
            FROM account_roles r JOIN accounts a ON a.person_id = r.person_id
            WHERE r.role = ${role}`,
        ListedRowSchema,
      );
      return rows.map(({ personId, status, mustChange }) => ({
        personId,
        status,
        awaitingFirstSignIn: status === 'active' && mustChange === 1,
      }));
    },

    /** The roles each of these people holds. */
    rolesOf: (ids: readonly string[]) =>
      db.all(
        sql`SELECT person_id AS personId, role FROM account_roles
            WHERE person_id IN (SELECT value FROM json_each(${JSON.stringify(ids)})) ORDER BY role`,
        z.object({ personId: z.string(), role: RoleSchema }),
      ),

    /** The person's ID while their account exists and `onlyIf` holds, else NULL: an audit guard. */
    accountWhile: (personId: string, onlyIf: SqlStatement): SqlStatement =>
      sql`(SELECT person_id FROM accounts WHERE person_id = ${personId} AND ${onlyIf})`,

    /** `personId` while `onlyIf` holds and nobody has, or ever had, this login code; else NULL. */
    newAccountWhile: (personId: string, loginCode: string, onlyIf: SqlStatement): SqlStatement =>
      sql`(SELECT ${personId} WHERE ${onlyIf}
            AND NOT EXISTS (SELECT 1 FROM accounts WHERE login_code = ${loginCode})
            AND NOT EXISTS (SELECT 1 FROM retired_login_codes WHERE code = ${loginCode}))`,

    holdsRole: (personId: string, role: Role): SqlStatement =>
      sql`EXISTS (SELECT 1 FROM account_roles WHERE person_id = ${personId} AND role = ${role})`,

    lacksRole: (personId: string, role: Role): SqlStatement =>
      sql`NOT EXISTS (SELECT 1 FROM account_roles WHERE person_id = ${personId} AND role = ${role})`,

    /** The account is active and holds the role. */
    activeWithRole: (personId: string, role: Role): SqlStatement =>
      sql`EXISTS (SELECT 1 FROM accounts a
                  JOIN account_roles r ON r.person_id = a.person_id AND r.role = ${role}
                  WHERE a.person_id = ${personId} AND a.status = 'active')`,

    accountsAbleTo: (role: Role): SqlStatement =>
      sql`SELECT a.person_id FROM accounts a
          JOIN account_roles r ON r.person_id = a.person_id AND r.role = ${role}
          WHERE a.status = 'active'`,

    holdsSeveralRoles: (personId: string): SqlStatement =>
      sql`(SELECT count(*) FROM account_roles WHERE person_id = ${personId}) > 1`,

    hasStatus: (personId: string, status: AccountStatus): SqlStatement =>
      sql`EXISTS (SELECT 1 FROM accounts WHERE person_id = ${personId} AND status = ${status})`,

    /** Its owner chose the password: no temporary one is waiting for a change. */
    choseOwnPassword: (personId: string): SqlStatement =>
      sql`EXISTS (SELECT 1 FROM accounts WHERE person_id = ${personId} AND must_change_password = 0)`,

    hasVersion: (personId: string, version: number): SqlStatement =>
      sql`EXISTS (SELECT 1 FROM accounts WHERE person_id = ${personId} AND version = ${version})`,

    /** Every one of these conditions. */
    all: (conditions: readonly SqlStatement[]): SqlStatement =>
      conditions.reduce((left, right) => sql`${left} AND ${right}`),

    async holds(condition: SqlStatement): Promise<boolean> {
      return (await db.first(sql`SELECT 1 AS present WHERE ${condition}`, Present)) !== null;
    },

    commitUnlessAborted: (statements: readonly SqlStatement[]): Promise<boolean> =>
      commitGuardedByAudit(db, statements),

    /**
     * A new temporary password, in place of whatever the account had; every session ends. The delay after
     * wrong passwords goes too, for it guarded the old one; the alert window stays (as D-096).
     */
    resetPassword: (
      personId: string,
      codeHmac: string,
      passwordHash: string,
      expiresAt: number,
      now: number,
    ): SqlStatement[] => [
      sql`UPDATE accounts SET password_hash = ${passwordHash}, must_change_password = 1,
                              temporary_password_expires_at = ${expiresAt}, version = version + 1,
                              updated_at = ${now}
          WHERE person_id = ${personId}`,
      sql`DELETE FROM sessions WHERE person_id = ${personId}`,
      sql`UPDATE login_throttle SET consecutive_failures = 0, delay_until = 0, updated_at = ${now}
          WHERE code_hmac = ${codeHmac}`,
    ],

    /** Neither the stored password nor a session opens anything, until an admin sets a new one (T2.0b). */
    refusePassword: (personId: string, now: number): SqlStatement =>
      sql`UPDATE accounts SET must_change_password = 1, temporary_password_expires_at = ${now}
          WHERE person_id = ${personId}`,
    passwordRefused: (personId: string, now: number): SqlStatement =>
      sql`EXISTS (SELECT 1 FROM accounts WHERE person_id = ${personId}
                    AND must_change_password = 1 AND temporary_password_expires_at <= ${now})`,

    /** Disables or enables the account; every session ends either way. */
    setStatus: (personId: string, status: AccountStatus, now: number): SqlStatement[] => [
      sql`UPDATE accounts SET status = ${status}, version = version + 1, updated_at = ${now}
          WHERE person_id = ${personId}`,
      sql`DELETE FROM sessions WHERE person_id = ${personId}`,
    ],

    // ---- The login throttle (D-075) ----

    /**
     * Charges one attempt against the account's throttle row, atomically, before any hashing (B1).
     * A single statement inserts the row or, when the current delay has passed, advances it; D1
     * serialises writes, so concurrent requests cannot all slip through one delay. The row is
     * `null` when the account is delayed: the attempt was not charged and must not hash. After
     * the n-th charged failure the delay is none for n < freeAttempts, then
     * `min(maxDelay, firstDelay * 2^(n - freeAttempts))`. A day without a failure restarts the
     * counters; the alert window (alertThreshold failures per windowMs) rolls independently.
     */
    async chargeAttempt(codeHmac: string, now: number): Promise<Charge | null> {
      const { freeAttempts, firstDelayMs, maxDelayMs, decayMs, alertThreshold, windowMs } =
        THROTTLE;
      const decayed = sql`(${now} - updated_at > ${decayMs})`;
      const windowOver = sql`(${now} - window_started_at > ${windowMs})`;
      const failures = sql`(CASE WHEN ${decayed} THEN 1 ELSE consecutive_failures + 1 END)`;
      const delay = sql`(CASE WHEN ${failures} < ${freeAttempts} THEN 0
        ELSE min(${maxDelayMs}, ${firstDelayMs} * (1 << (min(${failures}, ${freeAttempts + 4}) - ${freeAttempts}))) END)`;
      return db.first(
        sql`INSERT INTO login_throttle
              (code_hmac, consecutive_failures, delay_until, window_started_at, window_failures, alerted_at, updated_at)
            VALUES (${codeHmac}, 1, 0, ${now}, 1, NULL, ${now})
            ON CONFLICT (code_hmac) DO UPDATE SET
              consecutive_failures = ${failures},
              delay_until = ${now} + ${delay},
              window_started_at = CASE WHEN ${windowOver} THEN ${now} ELSE window_started_at END,
              window_failures = CASE WHEN ${windowOver} THEN 1 ELSE window_failures + 1 END,
              alerted_at = CASE WHEN ${windowOver} THEN NULL
                WHEN window_failures + 1 >= ${alertThreshold} AND alerted_at IS NULL THEN ${now}
                ELSE alerted_at END,
              updated_at = ${now}
            WHERE login_throttle.delay_until <= ${now}
            RETURNING consecutive_failures AS consecutiveFailures,
                      window_failures AS windowFailures, window_started_at AS windowStartedAt,
                      alerted_at AS alertedAt`,
        ChargeSchema,
      );
    },

    /** When the account may try again, or null when there is no row. */
    async delayUntil(codeHmac: string): Promise<number | null> {
      const row = await db.first(
        sql`SELECT delay_until AS delayUntil FROM login_throttle WHERE code_hmac = ${codeHmac}`,
        DelaySchema,
      );
      return row === null ? null : row.delayUntil;
    },

    /**
     * After a verified password: no delay, no consecutive failures, and this attempt's window charge
     * is undone, including an alert that same charge raised (a success must not suppress the next real
     * alert). `window_failures` and an earlier `alerted_at` otherwise stay, so the evidence survives.
     */
    resetThrottle: (codeHmac: string, now: number): SqlStatement =>
      sql`UPDATE login_throttle
          SET consecutive_failures = 0, delay_until = 0,
              window_failures = max(window_failures - 1, 0),
              alerted_at = CASE WHEN alerted_at = ${now} THEN NULL ELSE alerted_at END,
              updated_at = ${now}
          WHERE code_hmac = ${codeHmac}`,

    // ---- Sessions ----

    /**
     * A condition: the account is active and its password is still the one that was checked. Checking
     * takes tens of milliseconds, so whatever a sign-in opens is written only while this holds (D-114).
     */
    passwordStillCurrent: (personId: string, checkedHash: string): SqlStatement =>
      sql`EXISTS (SELECT 1 FROM accounts WHERE person_id = ${personId} AND status = 'active'
                  AND password_hash = ${checkedHash})`,

    /** A new sign-in's session, inserted only while `onlyIf` holds. */
    insertSession: (row: SessionRow, onlyIf: SqlStatement): SqlStatement =>
      sql`INSERT INTO sessions (${SESSION_COLUMNS}) SELECT ${sessionValues(row)} WHERE ${onlyIf}`,

    /**
     * The session a completed second factor opens (T0.5b, design R2). Its person comes from
     * `personFrom`, a scalar subselect the mfa module builds over its own tables (the factor marker
     * and the live step), and is kept only while that person's account is active and holds the admin
     * role (S12). Without `onlyIf`, a NULL person makes the NOT NULL constraint abort the whole batch
     * (the guard); with `onlyIf`, no row is selected while the condition is false (activation).
     */
    insertSessionFrom: (
      row: Omit<SessionRow, 'personId'>,
      personFrom: SqlStatement,
      onlyIf?: SqlStatement,
    ): SqlStatement =>
      sql`INSERT INTO sessions (${SESSION_COLUMNS})
          SELECT ${row.idHash},
                 (SELECT a.person_id FROM accounts a
                   WHERE a.person_id = ${personFrom} AND a.status = 'active'
                     AND EXISTS (SELECT 1 FROM account_roles r
                                 WHERE r.person_id = a.person_id AND r.role = 'admin')),
                 ${row.activeRole}, ${row.createdAt}, ${row.lastSeenAt}, ${row.idleExpiresAt},
                 ${row.absoluteExpiresAt}, ${row.reauthAt}, ${row.mfaAt}
          WHERE ${onlyIf ?? sql`1 = 1`}`,

    /**
     * A scalar subselect that yields `targetId` only while it is an active admin account other than
     * `callerId`, the caller is still an active admin, and the caller's session still exists (a peer
     * reset, T0.5b): a reset that revoked the caller first ends theirs. Used as a guarded column, its
     * NULL aborts the batch.
     */
    activeAdminPeer: (targetId: string, callerId: string, callerSessionKey: string): SqlStatement =>
      sql`(SELECT a.person_id FROM accounts a
            WHERE a.person_id = ${targetId} AND a.person_id <> ${callerId} AND a.status = 'active'
              AND EXISTS (SELECT 1 FROM account_roles r
                          WHERE r.person_id = a.person_id AND r.role = 'admin')
              AND ${liveAs(callerId, callerSessionKey, 'admin')})`,

    liveAs,

    /** Ends every session of the person (an MFA recovery, T0.5b). */
    endAllSessions: (personId: string): SqlStatement =>
      sql`DELETE FROM sessions WHERE person_id = ${personId}`,

    findSession: (idHash: string) =>
      db.first(
        sql`SELECT s.id_hash AS idHash, s.person_id AS personId, s.active_role AS activeRole,
                   s.created_at AS createdAt, s.last_seen_at AS lastSeenAt,
                   s.idle_expires_at AS idleExpiresAt, s.absolute_expires_at AS absoluteExpiresAt,
                   s.reauth_at AS reauthAt, s.mfa_at AS mfaAt,
                   a.must_change_password AS mustChangePassword,
                   a.temporary_password_expires_at AS temporaryPasswordExpiresAt,
                   a.status AS accountStatus,
                   (SELECT group_concat(r.role, ',') FROM account_roles r
                     WHERE r.person_id = s.person_id) AS roles
            FROM sessions s JOIN accounts a ON a.person_id = s.person_id
            WHERE s.id_hash = ${idHash}`,
        StoredSessionSchema,
      ),

    /** Sliding expiry: the only write a GET may cause, at most once per touch interval. */
    async touchSession(idHash: string, now: number, idleExpiresAt: number): Promise<void> {
      await db.run(
        sql`UPDATE sessions SET last_seen_at = ${now}, idle_expires_at = ${idleExpiresAt}
            WHERE id_hash = ${idHash}`,
      );
    },

    /** Deletes a session and tells whose it was; null when there was none. */
    async deleteSession(idHash: string): Promise<string | null> {
      const row = await db.first(
        sql`DELETE FROM sessions WHERE id_hash = ${idHash} RETURNING person_id AS personId`,
        PersonOnly,
      );
      return row === null ? null : row.personId;
    },

    /** A condition: the session row exists (guards an audit entry that records its creation). */
    sessionExists: (idHash: string): SqlStatement =>
      sql`EXISTS (SELECT 1 FROM sessions WHERE id_hash = ${idHash})`,

    deleteSessionStatement: (idHash: string): SqlStatement =>
      sql`DELETE FROM sessions WHERE id_hash = ${idHash}`,

    /**
     * Rotation: the new row is inserted only while the old session still exists (and, for a role
     * switch, while the account still holds the role), then the old row is deleted. In one batch,
     * so a concurrent logout is never resurrected.
     */
    rotateSession: (oldIdHash: string, next: SessionRow, requireRole?: Role): GuardedBatch => {
      const guarded = sql`INSERT INTO sessions (${SESSION_COLUMNS})
          SELECT ${sessionValues(next)}
          WHERE EXISTS (SELECT 1 FROM sessions WHERE id_hash = ${oldIdHash})
            AND ${
              requireRole === undefined
                ? sql`1 = 1`
                : sql`EXISTS (SELECT 1 FROM account_roles
                              WHERE person_id = ${next.personId} AND role = ${requireRole})`
            }`;
      return {
        statements: [guarded, sql`DELETE FROM sessions WHERE id_hash = ${oldIdHash}`],
        guarded,
      };
    },

    /**
     * A password change. The fresh session is inserted first, and only while the session that asked
     * still exists and the account is active (D-096): a peer reset, a recovery or any other revocation
     * that committed during the hashing ends the change, rather than the change outliving it. Then
     * the new hash and no forced change (only once the fresh session exists), every other session of
     * the account deleted, and `alsoEnd` (the second-factor steps the port ends with them).
     */
    changePassword: (
      personId: string,
      presentedIdHash: string,
      passwordHash: string,
      now: number,
      next: SessionRow,
      alsoEnd: readonly SqlStatement[] = [],
    ): GuardedBatch => {
      const guarded = sql`INSERT INTO sessions (${SESSION_COLUMNS})
          SELECT ${sessionValues(next)}
          WHERE EXISTS (SELECT 1 FROM sessions
                        WHERE id_hash = ${presentedIdHash} AND person_id = ${personId})
            AND EXISTS (SELECT 1 FROM accounts WHERE person_id = ${personId} AND status = 'active')`;
      const applied = sql`EXISTS (SELECT 1 FROM sessions WHERE id_hash = ${next.idHash})`;
      return {
        statements: [
          guarded,
          sql`UPDATE accounts SET password_hash = ${passwordHash}, must_change_password = 0,
                              temporary_password_expires_at = NULL, updated_at = ${now}
          WHERE person_id = ${personId} AND status = 'active' AND ${applied}`,
          // Unconditional: when nothing was inserted, the session that asked is gone (a revocation,
          // or a sign-out of that device) or the account is disabled. Ending every session and step
          // is the safe answer then, as a completed change would have done.
          sql`DELETE FROM sessions WHERE person_id = ${personId} AND id_hash <> ${next.idHash}`,
          ...alsoEnd,
        ],
        guarded,
      };
    },

    // ---- Role writers (the only ones outside account creation, T0.6, D-086) ----
    // A change of roles is a change of privilege, so every one of these deletes the account's
    // sessions in the same batch (tokens are rotated on any privilege change, batch plan section 9).
    // `roles-guard.node.test.ts` fails on any other writer of `account_roles`.

    /** A new person's account. Nobody can have a session yet, so there is none to end. */
    createAccount: (
      account: {
        readonly personId: string;
        readonly loginCode: string;
        readonly passwordHash: string;
        readonly expiresAt: number;
        readonly roles: readonly Role[];
      },
      now: number,
    ): SqlStatement[] => [
      sql`INSERT INTO accounts (person_id, login_code, password_hash, must_change_password, status,
                                created_at, updated_at, temporary_password_expires_at)
          VALUES (${account.personId}, ${account.loginCode}, ${account.passwordHash}, 1, 'active',
                  ${now}, ${now}, ${account.expiresAt})`,
      ...account.roles.map(
        (role) =>
          sql`INSERT INTO account_roles (person_id, role) VALUES (${account.personId}, ${role})`,
      ),
    ],

    /** Adds a role and ends every session of the account. */
    grantRole: (personId: string, role: Role): SqlStatement[] => [
      sql`INSERT INTO account_roles (person_id, role) VALUES (${personId}, ${role})`,
      sql`DELETE FROM sessions WHERE person_id = ${personId}`,
    ],

    /**
     * Removes a role and ends every session of the account. An account's last role is never removed (a
     * role-less account is unknown to the resolver): the batch's guard refuses it (`accountWhile`), and
     * so does the statement itself.
     */
    revokeRole: (personId: string, role: Role): SqlStatement[] => [
      sql`DELETE FROM account_roles WHERE person_id = ${personId} AND role = ${role}
            AND (SELECT count(*) FROM account_roles WHERE person_id = ${personId}) > 1`,
      sql`DELETE FROM sessions WHERE person_id = ${personId}`,
    ],

    /**
     * Erasure (D-089): moves the login code to `retired_login_codes` (a code is never reused), then
     * deletes the throttle row (keyed by the code's HMAC), the sessions, the roles and the account.
     * Anonymising and hard deleting are the same here: an account holds no subject history.
     */
    // Always every person-keyed statement, even when no account was found at read time: an account
    // created between the read and the commit is still erased. Only the throttle row needs the code.
    eraseAccount: (personId: string, codeHmac: string | null): SqlStatement[] => [
      sql`INSERT INTO retired_login_codes (code) SELECT login_code FROM accounts WHERE person_id = ${personId}`,
      ...(codeHmac === null ? [] : [sql`DELETE FROM login_throttle WHERE code_hmac = ${codeHmac}`]),
      sql`DELETE FROM sessions WHERE person_id = ${personId}`,
      sql`DELETE FROM account_roles WHERE person_id = ${personId}`,
      sql`DELETE FROM accounts WHERE person_id = ${personId}`,
    ],

    // ---- End of the role writers ----

    /**
     * Opportunistic cleanup inside a write batch (S9), and the daily cleanup job (D-107): at most
     * `limit` expired sessions and idle throttle rows. A throttle row with a future delay or an open alert window is never
     * removed: its last update is within a day, so it is not idle.
     */
    housekeeping: (now: number, limit: number = HOUSEKEEPING_LIMIT): SqlStatement[] => [
      sql`DELETE FROM sessions WHERE rowid IN (
            SELECT rowid FROM sessions
            WHERE absolute_expires_at < ${now} OR idle_expires_at < ${now} LIMIT ${limit})`,
      sql`DELETE FROM login_throttle WHERE rowid IN (
            SELECT rowid FROM login_throttle
            WHERE updated_at < ${now - THROTTLE.decayMs} AND delay_until <= ${now}
              AND (alerted_at IS NULL OR window_started_at < ${now - THROTTLE.windowMs})
            LIMIT ${limit})`,
    ],
  };
}

export type AccountsRepository = ReturnType<typeof createAccountsRepository>;
