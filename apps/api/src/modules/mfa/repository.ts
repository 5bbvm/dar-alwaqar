// Persistence for the mfa module (T0.5b). Statements that belong in a larger atomic batch are
// returned, not run: the login batch that opens a pending step is run by accounts.
import { z } from 'zod';
import type { Database } from '../../platform/db/database.ts';
import { type SqlStatement, sql } from '../../platform/db/sql.ts';
import {
  MAX_PENDING_PER_PERSON,
  MFA_PHASES,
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

/** A pending row to open. */
export interface PendingRow {
  readonly idHash: string;
  readonly personId: string;
  readonly purpose: 'verify' | 'enroll';
  readonly createdAt: number;
  readonly expiresAt: number;
}

export function createMfaRepository(db: Database) {
  return {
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
     * the person is still in the phase that was read (`guarded`), and then, only if it was, the
     * person's oldest live rows beyond the cap are deleted (never the new one). Deleting a pending row also deletes the
     * factors it staged (ON DELETE CASCADE).
     */
    openPending(row: PendingRow, phase: MfaPhase) {
      const guarded = sql`INSERT INTO mfa_pending (id_hash, person_id, purpose, created_at, expires_at)
          SELECT ${row.idHash}, ${row.personId}, ${row.purpose}, ${row.createdAt}, ${row.expiresAt}
          WHERE EXISTS (SELECT 1 FROM mfa_state WHERE person_id = ${row.personId} AND phase = ${phase})`;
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
