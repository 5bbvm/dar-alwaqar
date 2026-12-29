// Persistence for the mfa module (T0.5b). Statements that belong in a larger atomic batch are
// returned, not run: the login batch that opens a pending step is run by accounts.
import { z } from 'zod';
import type { Database } from '../../platform/db/database.ts';
import { isConstraintAbort, isGuardAbort } from '../../platform/db/guard.ts';
import { type SqlStatement, sql } from '../../platform/db/sql.ts';
import {
  CHALLENGE_LIFETIME_MS,
  MAX_PENDING_PER_PERSON,
  MFA_PHASES,
  MFA_THROTTLE,
  type MfaPhase,
  PENDING_HOUSEKEEPING_LIMIT,
} from './model.ts';

const GateStateSchema = z.object({
  phase: z.enum(MFA_PHASES),
  totp: z.number().int(),
  passkeys: z.number().int(),
  recoveryCodes: z.number().int(),
  enrolmentCodes: z.number().int(),
});
export type GateState = z.output<typeof GateStateSchema>;

const PendingSchema = z.object({
  personId: z.string(),
  purpose: z.enum(['verify', 'enroll']),
  expiresAt: z.number().int(),
});
export type StoredPending = z.output<typeof PendingSchema>;

const Flag = z.number().int().min(0).max(1);
const PhaseSchema = z.enum(MFA_PHASES);

const SealedTotpSchema = z.object({
  id: z.string(),
  keyId: z.string(),
  iv: z.string(),
  ciphertext: z.string(),
  lastUsedStep: z.number().int(),
});
/** A TOTP secret row as stored: sealed under MFA_TOTP_KEYS. */
export type SealedTotp = z.output<typeof SealedTotpSchema>;

const TotpVerifyStateSchema = z.object({
  phase: PhaseSchema,
  id: z.string().nullable(),
  keyId: z.string().nullable(),
  iv: z.string().nullable(),
  ciphertext: z.string().nullable(),
  lastUsedStep: z.number().int().nullable(),
});

const DescriptorSchema = z.object({ credentialId: z.string(), transports: z.string().nullable() });
export type StoredDescriptor = z.output<typeof DescriptorSchema>;

const PasskeySchema = z
  .object({
    id: z.string(),
    publicKey: z.string(),
    signCount: z.number().int(),
    backupEligible: Flag,
  })
  .transform((row) => ({ ...row, backupEligible: row.backupEligible === 1 }));
export type StoredPasskey = z.output<typeof PasskeySchema>;

const ChallengeSchema = z.object({
  challenge: z.string().nullable(),
  challengeExpiresAt: z.number().int().nullable(),
});

const CodeRowSchema = z.object({
  id: z.string(),
  kind: z.enum(['recovery', 'enrolment']),
  codeHmac: z.string(),
  keyId: z.string(),
});
export type StoredCode = z.output<typeof CodeRowSchema>;

const PersonOnly = z.object({ personId: z.string() });
const PhaseOnly = z.object({ phase: PhaseSchema });
const Present = z.object({ present: z.literal(1) });
const DelaySchema = z.object({ delayUntil: z.number().int() });

const ChargeSchema = z.object({
  windowFailures: z.number().int(),
  windowStartedAt: z.number().int(),
  alertedAt: z.number().int().nullable(),
});
export type MfaCharge = z.output<typeof ChargeSchema>;

const StagedTotpSchema = SealedTotpSchema.extend({ confirmedAt: z.number().int().nullable() });
export type StagedTotp = z.output<typeof StagedTotpSchema>;

/** A sealed secret to store. */
export interface SealedSecret {
  readonly keyId: string;
  readonly iv: string;
  readonly ciphertext: string;
}

/** A verified passkey to stage. */
export interface PasskeyRow {
  readonly id: string;
  readonly personId: string;
  readonly credentialId: string;
  readonly publicKey: string;
  readonly alg: number;
  readonly signCount: number;
  readonly transports: string | null;
  readonly backupEligible: boolean;
  readonly backedUp: boolean;
}

/** A code to store: its HMAC only, never the code. */
export interface CodeRow {
  readonly id: string;
  readonly codeHmac: string;
  readonly keyId: string;
}

/** A pending row to open. */
export interface PendingRow {
  readonly idHash: string;
  readonly personId: string;
  readonly purpose: 'verify' | 'enroll';
  readonly createdAt: number;
  readonly expiresAt: number;
}

/**
 * The code kinds a phase accepts (design R5 S3): recovery codes while `active` or `recovering`, the
 * enrolment code only while `recovering`.
 */
function usableKind(kind: SqlStatement, phase: SqlStatement): SqlStatement {
  return sql`((${kind} = 'recovery' AND ${phase} IN ('active', 'recovering'))
           OR (${kind} = 'enrolment' AND ${phase} = 'recovering'))`;
}

/**
 * An enrolment step that is live, and MFA that is not active (rule R3-ii). The phase CHECK leaves
 * exactly the two enrolling phases besides `active`, so neither is named here.
 */
function liveEnrolment(idHash: string, personId: string, now: number): SqlStatement {
  return sql`EXISTS (SELECT 1 FROM mfa_pending
                    WHERE id_hash = ${idHash} AND person_id = ${personId} AND purpose = 'enroll'
                      AND expires_at > ${now})
          AND EXISTS (SELECT 1 FROM mfa_state WHERE person_id = ${personId} AND phase <> 'active')`;
}

/** The columns whose NOT NULL failure is a guard abort in this module's batches (design R2). */
export type GuardColumn = 'sessions.person_id' | 'mfa_pending.person_id' | 'audit_log.subject_id';

export function createMfaRepository(db: Database) {
  return {
    /**
     * Runs a batch as one transaction and returns each statement's change count. `aborted`: the NOT
     * NULL guard on one of `guards` failed; `conflict`: the credential ID is already stored (with
     * `credentialConflict`). Either way everything rolled back. Any other failure throws.
     */
    async commit(
      statements: readonly SqlStatement[],
      guards: readonly GuardColumn[] = [],
      credentialConflict = false,
    ): Promise<readonly number[] | 'aborted' | 'conflict'> {
      try {
        return await db.commit(statements);
      } catch (error) {
        if (guards.some((column) => isGuardAbort(error, column))) return 'aborted';
        if (
          credentialConflict &&
          isConstraintAbort(error, 'UNIQUE', 'mfa_passkeys.credential_id')
        ) {
          return 'conflict';
        }
        throw error;
      }
    },

    /**
     * The person's MFA phase and the factors a login could use: confirmed factors only (a staged
     * one belongs to an enrolment in progress, design R3 rule i), unused recovery codes and an
     * unused, unexpired enrolment code.
     */
    readGateState: (personId: string, now: number): Promise<GateState | null> =>
      db.first(
        sql`SELECT s.phase AS phase,
                   (SELECT count(*) FROM mfa_totp t
                     WHERE t.person_id = s.person_id AND t.enrol_id_hash IS NULL) AS totp,
                   (SELECT count(*) FROM mfa_passkeys p
                     WHERE p.person_id = s.person_id AND p.enrol_id_hash IS NULL) AS passkeys,
                   (SELECT count(*) FROM mfa_codes c
                     WHERE c.person_id = s.person_id AND c.kind = 'recovery'
                       AND c.used_at IS NULL) AS recoveryCodes,
                   (SELECT count(*) FROM mfa_codes c
                     WHERE c.person_id = s.person_id AND c.kind = 'enrolment' AND c.used_at IS NULL
                       AND c.expires_at > ${now}) AS enrolmentCodes
            FROM mfa_state s WHERE s.person_id = ${personId}`,
        GateStateSchema,
      ),

    /**
     * Opens a pending step: expired rows are cleaned up first, the new row is inserted only while
     * the person is still in the phase that was read and `onlyIf` holds (`guarded`), and then, only
     * if it was, the person's oldest live rows beyond the cap are deleted (never the new one).
     * Deleting a pending row also deletes the factors it staged (ON DELETE CASCADE).
     */
    openPending(row: PendingRow, phase: MfaPhase, onlyIf: SqlStatement) {
      const guarded = sql`INSERT INTO mfa_pending (id_hash, person_id, purpose, created_at, expires_at)
          SELECT ${row.idHash}, ${row.personId}, ${row.purpose}, ${row.createdAt}, ${row.expiresAt}
          WHERE EXISTS (SELECT 1 FROM mfa_state WHERE person_id = ${row.personId} AND phase = ${phase})
            AND (${onlyIf})`;
      return {
        statements: [
          sql`DELETE FROM mfa_pending WHERE rowid IN (
                SELECT rowid FROM mfa_pending WHERE expires_at <= ${row.createdAt}
                LIMIT ${PENDING_HOUSEKEEPING_LIMIT})`,
          guarded,
          sql`DELETE FROM mfa_pending
              WHERE person_id = ${row.personId} AND id_hash <> ${row.idHash}
                AND EXISTS (SELECT 1 FROM mfa_pending WHERE id_hash = ${row.idHash})
                AND id_hash NOT IN (
                  SELECT id_hash FROM mfa_pending
                  WHERE person_id = ${row.personId} AND id_hash <> ${row.idHash}
                  ORDER BY created_at DESC, id_hash DESC
                  LIMIT ${MAX_PENDING_PER_PERSON - 1})`,
        ],
        guarded,
      };
    },

    endPending: (idHash: string): SqlStatement =>
      sql`DELETE FROM mfa_pending WHERE id_hash = ${idHash}`,

    revokeAllPending: (personId: string): SqlStatement =>
      sql`DELETE FROM mfa_pending WHERE person_id = ${personId}`,

    // ---- Verify: reads ----

    /** The person's phase and confirmed TOTP secret (the columns are null when there is none). */
    readTotpForVerify: (personId: string) =>
      db.first(
        sql`SELECT s.phase AS phase, t.id AS id, t.key_id AS keyId, t.iv AS iv,
                   t.ciphertext AS ciphertext, t.last_used_step AS lastUsedStep
            FROM mfa_state s
            LEFT JOIN mfa_totp t ON t.person_id = s.person_id AND t.enrol_id_hash IS NULL
            WHERE s.person_id = ${personId}`,
        TotpVerifyStateSchema,
      ),

    /** A condition: MFA is not active for the person, or was never set up. */
    notActive: (personId: string): SqlStatement =>
      sql`NOT EXISTS (SELECT 1 FROM mfa_state WHERE person_id = ${personId} AND phase = 'active')`,

    activeAmong: async (ids: readonly string[]): Promise<string[]> =>
      (
        await db.all(
          sql`SELECT person_id AS personId FROM mfa_state
              WHERE phase = 'active'
                AND person_id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`,
          PersonOnly,
        )
      ).map((row) => row.personId),

    readPhase: async (personId: string): Promise<MfaPhase | null> =>
      (await db.first(sql`SELECT phase FROM mfa_state WHERE person_id = ${personId}`, PhaseOnly))
        ?.phase ?? null,

    /**
     * The person's confirmed passkeys, for `allowCredentials` (rule R3-i: a staged one belongs to an
     * enrolment in progress and is never offered at login).
     */
    confirmedPasskeys: (personId: string): Promise<StoredDescriptor[]> =>
      db.all(
        sql`SELECT credential_id AS credentialId, transports FROM mfa_passkeys
            WHERE person_id = ${personId} AND enrol_id_hash IS NULL
            ORDER BY created_at`,
        DescriptorSchema,
      ),

    // webauthn:L3-7.2-s5 webauthn:L3-7.2-s6:caller (the credential is looked up by rawId among this person's
    // confirmed passkeys, which are exactly what allowCredentials offered)
    findPasskeyForAssertion: (personId: string, credentialId: string) =>
      db.first(
        sql`SELECT id, public_key AS publicKey, sign_count AS signCount,
                   backup_eligible AS backupEligible
            FROM mfa_passkeys
            WHERE person_id = ${personId} AND credential_id = ${credentialId}
              AND enrol_id_hash IS NULL`,
        PasskeySchema,
      ),

    /** The challenge stored on a step, if any. */
    readChallenge: (idHash: string) =>
      db.first(
        sql`SELECT challenge, challenge_expires_at AS challengeExpiresAt
            FROM mfa_pending WHERE id_hash = ${idHash}`,
        ChallengeSchema,
      ),

    /**
     * Stores a fresh challenge on a live step, replacing any earlier one; it never outlives the step.
     * Returns the number of rows changed: 0 means the step is gone.
     */
    setChallenge: (idHash: string, challenge: string, now: number): Promise<number> =>
      db.run(
        sql`UPDATE mfa_pending
            SET challenge = ${challenge},
                challenge_expires_at = min(${now + CHALLENGE_LIFETIME_MS}, expires_at)
            WHERE id_hash = ${idHash} AND expires_at > ${now}`,
      ),

    // webauthn:L3-7.1-s8:caller webauthn:L3-7.2-s11:caller (the challenge is single use: consumed by this one
    // conditional UPDATE before the response is verified, and gone even if verification then fails)
    consumeChallenge: (idHash: string, challenge: string, now: number): Promise<number> =>
      db.run(
        sql`UPDATE mfa_pending SET challenge = NULL, challenge_expires_at = NULL
            WHERE id_hash = ${idHash} AND challenge = ${challenge}
              AND challenge_expires_at > ${now} AND expires_at > ${now}`,
      ),

    /**
     * The codes a login in this phase may use (design R5 S3): recovery codes while `active` or
     * `recovering`, the enrolment code only while `recovering` and unexpired; unused only.
     */
    usableCodes: (personId: string, now: number): Promise<StoredCode[]> =>
      db.all(
        sql`SELECT c.id AS id, c.kind AS kind, c.code_hmac AS codeHmac, c.key_id AS keyId
            FROM mfa_codes c JOIN mfa_state s ON s.person_id = c.person_id
            WHERE c.person_id = ${personId} AND c.used_at IS NULL
              AND (c.expires_at IS NULL OR c.expires_at > ${now})
              AND ${usableKind(sql`c.kind`, sql`s.phase`)}`,
        CodeRowSchema,
      ),

    // ---- The MFA throttle (design §3.10) ----

    /**
     * Charges one attempt before any check, atomically, as accounts' login throttle does: the row
     * advances only once its current delay has passed, so concurrent guesses cannot slip through one
     * delay. Null when the person is delayed or has no MFA state; nothing was charged.
     */
    chargeThrottle(personId: string, now: number): Promise<MfaCharge | null> {
      const { freeAttempts, firstDelayMs, maxDelayMs, decayMs, alertThreshold, windowMs } =
        MFA_THROTTLE;
      const decayed = sql`(${now} - updated_at > ${decayMs})`;
      const windowOver = sql`(${now} - window_started_at > ${windowMs})`;
      const failures = sql`(CASE WHEN ${decayed} THEN 1 ELSE consecutive_failures + 1 END)`;
      const delay = sql`(CASE WHEN ${failures} < ${freeAttempts} THEN 0
        ELSE min(${maxDelayMs}, ${firstDelayMs} * (1 << (min(${failures}, ${freeAttempts + 6}) - ${freeAttempts}))) END)`;
      return db.first(
        sql`UPDATE mfa_state SET
              consecutive_failures = ${failures},
              delay_until = ${now} + ${delay},
              window_started_at = CASE WHEN ${windowOver} THEN ${now} ELSE window_started_at END,
              window_failures = CASE WHEN ${windowOver} THEN 1 ELSE window_failures + 1 END,
              alerted_at = CASE WHEN ${windowOver} THEN NULL
                WHEN window_failures + 1 >= ${alertThreshold} AND alerted_at IS NULL THEN ${now}
                ELSE alerted_at END,
              updated_at = ${now}
            WHERE person_id = ${personId} AND delay_until <= ${now}
            RETURNING window_failures AS windowFailures, window_started_at AS windowStartedAt,
                      alerted_at AS alertedAt`,
        ChargeSchema,
      );
    },

    /** When the person may try again; null without MFA state. */
    throttleDelayUntil: async (personId: string): Promise<number | null> =>
      (
        await db.first(
          sql`SELECT delay_until AS delayUntil FROM mfa_state WHERE person_id = ${personId}`,
          DelaySchema,
        )
      )?.delayUntil ?? null,

    /**
     * After a completed factor: no delay, no consecutive failures, and this attempt's window charge
     * undone (with an alert that same charge raised); earlier window evidence stays.
     */
    resetThrottle: (personId: string, now: number): SqlStatement =>
      sql`UPDATE mfa_state
          SET consecutive_failures = 0, delay_until = 0,
              window_failures = max(window_failures - 1, 0),
              alerted_at = CASE WHEN alerted_at = ${now} THEN NULL ELSE alerted_at END,
              updated_at = ${now}
          WHERE person_id = ${personId}`,

    // ---- Verify: the final batches (design R2: marker, then the NOT NULL guard, then effects) ----

    /**
     * Marks the TOTP secret used at `step` by this request: only a later step than the last one
     * passes (replay and a concurrent duplicate both change nothing). A secret sealed under an old key
     * is re-sealed under the current one in the same statement (design §3.6).
     */
    markTotpUsed: (
      totpId: string,
      step: number,
      requestId: string,
      resealed: SealedSecret | null,
    ): SqlStatement =>
      sql`UPDATE mfa_totp
          SET last_used_step = ${step}, last_used_request = ${requestId}${
            resealed === null
              ? sql``
              : sql`, key_id = ${resealed.keyId}, iv = ${resealed.iv}, ciphertext = ${resealed.ciphertext}`
          }
          WHERE id = ${totpId} AND enrol_id_hash IS NULL AND last_used_step < ${step}`,

    /**
     * The guard: the person of a live verify step whose TOTP secret this request just marked, while
     * MFA is active. NULL otherwise, which aborts the batch.
     */
    personFromTotp: (idHash: string, totpId: string, requestId: string, now: number) =>
      sql`(SELECT p.person_id FROM mfa_pending p
            JOIN mfa_totp t ON t.person_id = p.person_id
            JOIN mfa_state s ON s.person_id = p.person_id
           WHERE p.id_hash = ${idHash} AND p.purpose = 'verify' AND p.expires_at > ${now}
             AND t.id = ${totpId} AND t.last_used_request = ${requestId}
             AND s.phase = 'active')`,

    // webauthn:L3-7.2-s24 (the sign count and backup state are updated in the batch that opens the
    // session; the counter must still move forward, or both be zero)
    markPasskeyUsed: (
      passkeyId: string,
      signCount: number,
      backedUp: boolean,
      requestId: string,
      now: number,
    ): SqlStatement =>
      sql`UPDATE mfa_passkeys
          SET sign_count = ${signCount}, backed_up = ${backedUp ? 1 : 0}, last_used_at = ${now},
              last_used_request = ${requestId}
          WHERE id = ${passkeyId} AND enrol_id_hash IS NULL
            AND (sign_count < ${signCount} OR (sign_count = 0 AND ${signCount} = 0))`,

    /** The guard for a passkey login, as `personFromTotp`. */
    personFromPasskey: (idHash: string, passkeyId: string, requestId: string, now: number) =>
      sql`(SELECT p.person_id FROM mfa_pending p
            JOIN mfa_passkeys k ON k.person_id = p.person_id
            JOIN mfa_state s ON s.person_id = p.person_id
           WHERE p.id_hash = ${idHash} AND p.purpose = 'verify' AND p.expires_at > ${now}
             AND k.id = ${passkeyId} AND k.last_used_request = ${requestId}
             AND s.phase = 'active')`,

    /**
     * Marks a code used by this request, while it is still usable by this person in the current
     * phase (design R5 S3). A second use, a used or expired code, or a kind the phase does not allow
     * changes nothing.
     */
    markCodeUsed: (codeId: string, personId: string, requestId: string, now: number) =>
      sql`UPDATE mfa_codes SET used_at = ${now}, used_request = ${requestId}
          WHERE id = ${codeId} AND person_id = ${personId} AND used_at IS NULL
            AND (expires_at IS NULL OR expires_at > ${now})
            AND EXISTS (SELECT 1 FROM mfa_state s
                        WHERE s.person_id = ${personId}
                          AND ${usableKind(sql`mfa_codes.kind`, sql`s.phase`)})`,

    /**
     * The guarded INSERT of the enrolment step a code opens: its person comes from the live verify step
     * and the code this request just marked; NULL aborts the batch.
     */
    openEnrolFromCode: (
      row: PendingRow,
      fromIdHash: string,
      codeId: string,
      requestId: string,
    ): SqlStatement =>
      sql`INSERT INTO mfa_pending (id_hash, person_id, purpose, created_at, expires_at)
          VALUES (${row.idHash},
                  (SELECT p.person_id FROM mfa_pending p
                     JOIN mfa_codes c ON c.person_id = p.person_id
                    WHERE p.id_hash = ${fromIdHash} AND p.purpose = 'verify'
                      AND p.expires_at > ${row.createdAt}
                      AND c.id = ${codeId} AND c.used_request = ${requestId}),
                  'enroll', ${row.createdAt}, ${row.expiresAt})`,

    /** The person of a step (the audit subject of the enrolment a code opened). */
    personOfPending: (idHash: string): SqlStatement =>
      sql`(SELECT person_id FROM mfa_pending WHERE id_hash = ${idHash})`,

    /**
     * A recovery (design R1): the person's TOTP secret and passkeys go, and MFA enters
     * `recovering`. Their remaining recovery codes stay valid until the new activation.
     */
    enterRecovery: (personId: string, now: number): SqlStatement[] => [
      sql`DELETE FROM mfa_totp WHERE person_id = ${personId}`,
      sql`DELETE FROM mfa_passkeys WHERE person_id = ${personId}`,
      sql`UPDATE mfa_state SET phase = 'recovering', updated_at = ${now} WHERE person_id = ${personId}`,
    ],

    /**
     * A peer reset (D-039.4, design R1): every step, factor and code of the person goes, MFA enters
     * `recovering` (created so if the person had no MFA state), and one enrolment code is issued. The
     * delay is cleared, because only that 128-bit code can be used now; the alert window is kept, so
     * the failure history still counts. The caller's guarded audit entry comes first: when it aborts,
     * none of this runs.
     */
    resetToRecovery: (
      personId: string,
      code: CodeRow,
      now: number,
      expiresAt: number,
    ): SqlStatement[] => [
      sql`DELETE FROM mfa_pending WHERE person_id = ${personId}`,
      sql`DELETE FROM mfa_totp WHERE person_id = ${personId}`,
      sql`DELETE FROM mfa_passkeys WHERE person_id = ${personId}`,
      sql`DELETE FROM mfa_codes WHERE person_id = ${personId}`,
      sql`INSERT INTO mfa_state (person_id, phase, activated_at, consecutive_failures, delay_until,
                                 window_started_at, window_failures, alerted_at, updated_at)
          VALUES (${personId}, 'recovering', NULL, 0, 0, ${now}, 0, NULL, ${now})
          ON CONFLICT (person_id) DO UPDATE
            SET phase = 'recovering', consecutive_failures = 0, delay_until = 0,
                updated_at = excluded.updated_at`,
      sql`INSERT INTO mfa_codes (id, person_id, kind, code_hmac, key_id, created_at, expires_at)
          VALUES (${code.id}, ${personId}, 'enrolment', ${code.codeHmac}, ${code.keyId}, ${now},
                  ${expiresAt})`,
    ],

    /** Every step of the person but one. */
    endOtherPending: (personId: string, keepIdHash: string): SqlStatement =>
      sql`DELETE FROM mfa_pending WHERE person_id = ${personId} AND id_hash <> ${keepIdHash}`,

    // ---- Enrol ----

    /** This step's staged TOTP secret, confirmed or not. */
    stagedTotp: (idHash: string): Promise<StagedTotp | null> =>
      db.first(
        sql`SELECT id, key_id AS keyId, iv, ciphertext, last_used_step AS lastUsedStep,
                   confirmed_at AS confirmedAt
            FROM mfa_totp WHERE enrol_id_hash = ${idHash}`,
        StagedTotpSchema,
      ),

    /** Whether this step has staged a passkey. */
    hasStagedPasskey: async (idHash: string): Promise<boolean> =>
      (await db.first(
        sql`SELECT 1 AS present FROM mfa_passkeys WHERE enrol_id_hash = ${idHash} LIMIT 1`,
        Present,
      )) !== null,

    /** Every credential the person holds or has staged in this step, for `excludeCredentials`. */
    excludedPasskeys: (personId: string, idHash: string): Promise<StoredDescriptor[]> =>
      db.all(
        sql`SELECT credential_id AS credentialId, transports FROM mfa_passkeys
            WHERE person_id = ${personId} AND (enrol_id_hash IS NULL OR enrol_id_hash = ${idHash})`,
        DescriptorSchema,
      ),

    // webauthn:L3-7.1-s26 (a credential ID registered to anyone, staged or not, is refused; the
    // UNIQUE index is the backstop for a concurrent registration)
    credentialIdTaken: async (credentialId: string): Promise<boolean> =>
      (await db.first(
        sql`SELECT 1 AS present FROM mfa_passkeys WHERE credential_id = ${credentialId}`,
        Present,
      )) !== null,

    /**
     * Stages a new TOTP secret for an enrolment step, replacing any this step staged before; inserted
     * only while the step is live and MFA is not active (rule R3-ii). `guarded` is the INSERT.
     */
    stageTotp(totpId: string, personId: string, idHash: string, sealed: SealedSecret, now: number) {
      const guarded = sql`INSERT INTO mfa_totp
            (id, person_id, key_id, iv, ciphertext, last_used_step, created_at, confirmed_at, enrol_id_hash)
          SELECT ${totpId}, ${personId}, ${sealed.keyId}, ${sealed.iv}, ${sealed.ciphertext}, 0, ${now}, NULL, ${idHash}
          WHERE ${liveEnrolment(idHash, personId, now)}`;
      return {
        statements: [sql`DELETE FROM mfa_totp WHERE enrol_id_hash = ${idHash}`, guarded],
        guarded,
      };
    },

    /**
     * Confirms this step's staged secret with a code at `step`, recording the step so that code
     * cannot be replayed at a later login.
     */
    confirmTotp: (totpId: string, personId: string, idHash: string, step: number, now: number) =>
      sql`UPDATE mfa_totp SET confirmed_at = ${now}, last_used_step = ${step}
          WHERE id = ${totpId} AND enrol_id_hash = ${idHash} AND confirmed_at IS NULL
            AND ${liveEnrolment(idHash, personId, now)}`,

    // webauthn:L3-7.1-s27 (the credential record: ID, COSE key, algorithm, counter, transports and
    // both backup flags; UV is always required, so it is not stored)
    stagePasskey(row: PasskeyRow, idHash: string, now: number) {
      const guarded = sql`INSERT INTO mfa_passkeys
            (id, person_id, credential_id, public_key, alg, sign_count, transports, backup_eligible,
             backed_up, created_at, enrol_id_hash)
          SELECT ${row.id}, ${row.personId}, ${row.credentialId}, ${row.publicKey}, ${row.alg},
                 ${row.signCount}, ${row.transports}, ${row.backupEligible ? 1 : 0},
                 ${row.backedUp ? 1 : 0}, ${now}, ${idHash}
          WHERE ${liveEnrolment(idHash, row.personId, now)}`;
      return {
        statements: [sql`DELETE FROM mfa_passkeys WHERE enrol_id_hash = ${idHash}`, guarded],
        guarded,
      };
    },

    /**
     * Activation (design R2, R5 S2), for the batch of the request that completes the second factor.
     * `marker` claims the step for this request only when both factors are staged and confirmed, the
     * step is live and MFA is not active; its change count says whether this request activated. Every
     * other statement holds only under `activated` (the step carries this request's marker).
     */
    activation(
      personId: string,
      idHash: string,
      requestId: string,
      now: number,
      codes: readonly CodeRow[],
    ) {
      const activated = sql`EXISTS (SELECT 1 FROM mfa_pending
          WHERE id_hash = ${idHash} AND activating_request = ${requestId})`;
      const marker = sql`UPDATE mfa_pending SET activating_request = ${requestId}
          WHERE id_hash = ${idHash} AND activating_request IS NULL
            AND ${liveEnrolment(idHash, personId, now)}
            AND EXISTS (SELECT 1 FROM mfa_totp
                        WHERE enrol_id_hash = ${idHash} AND confirmed_at IS NOT NULL)
            AND EXISTS (SELECT 1 FROM mfa_passkeys WHERE enrol_id_hash = ${idHash})`;
      return {
        marker,
        activated,
        effects: [
          // Confirmed factors from before (none are expected) make way: the unique index holds.
          sql`DELETE FROM mfa_totp WHERE person_id = ${personId} AND enrol_id_hash IS NULL AND ${activated}`,
          sql`DELETE FROM mfa_passkeys WHERE person_id = ${personId} AND enrol_id_hash IS NULL AND ${activated}`,
          sql`UPDATE mfa_totp SET enrol_id_hash = NULL WHERE enrol_id_hash = ${idHash} AND ${activated}`,
          sql`UPDATE mfa_passkeys SET enrol_id_hash = NULL WHERE enrol_id_hash = ${idHash} AND ${activated}`,
          sql`UPDATE mfa_state
              SET phase = 'active', activated_at = ${now}, consecutive_failures = 0, delay_until = 0,
                  updated_at = ${now}
              WHERE person_id = ${personId} AND ${activated}`,
          sql`DELETE FROM mfa_codes WHERE person_id = ${personId} AND ${activated}`,
          ...codes.map(
            (code) => sql`INSERT INTO mfa_codes (id, person_id, kind, code_hmac, key_id, created_at)
                SELECT ${code.id}, ${personId}, 'recovery', ${code.codeHmac}, ${code.keyId}, ${now}
                WHERE ${activated}`,
          ),
        ],
      };
    },

    /**
     * Every step of the person, once `condition` holds (the new session exists). Deleting a step also
     * deletes the factors it staged: a factor planted through another step is purged (design §5).
     */
    endAllPendingWhen: (personId: string, condition: SqlStatement): SqlStatement =>
      sql`DELETE FROM mfa_pending WHERE person_id = ${personId} AND ${condition}`,

    findPending: (idHash: string): Promise<StoredPending | null> =>
      db.first(
        sql`SELECT person_id AS personId, purpose, expires_at AS expiresAt
            FROM mfa_pending WHERE id_hash = ${idHash}`,
        PendingSchema,
      ),

    /**
     * Erasure (D-089): every MFA row of the person. Factors and codes first, then the pending rows
     * (which would cascade to staged factors anyway), then the state. None of it is subject history.
     */
    eraseAll: (personId: string): SqlStatement[] => [
      sql`DELETE FROM mfa_codes WHERE person_id = ${personId}`,
      sql`DELETE FROM mfa_passkeys WHERE person_id = ${personId}`,
      sql`DELETE FROM mfa_totp WHERE person_id = ${personId}`,
      sql`DELETE FROM mfa_pending WHERE person_id = ${personId}`,
      sql`DELETE FROM mfa_state WHERE person_id = ${personId}`,
    ],
  };
}

export type MfaRepository = ReturnType<typeof createMfaRepository>;
