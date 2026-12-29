// The second-factor port (T0.5b, design §1.2). Accounts declares it; the mfa module implements it;
// `app.ts` wires them, so accounts never imports mfa. The port contributes statements to accounts'
// own batches (login, logout, password change): accounts still runs every batch, and never writes an
// mfa table itself.
import type { BatchStatement } from '../repository.ts';

export type { BatchStatement } from '../repository.ts';

/** A factor a pending step can be completed with. `code`: a recovery code or an enrolment code. */
export type SecondFactor = 'totp' | 'passkey' | 'code';

export interface SecondFactorBeginInput {
  readonly personId: string;
  readonly mustChangePassword: boolean;
  /** The `__Host-mfa` token the browser presented, if any: it is ended by the new step. */
  readonly presentedPendingToken: string | null;
  /** The step is opened only while this holds: the checked password is still current (D-114). */
  readonly onlyIf: BatchStatement;
  readonly now: number;
}

/** What starting a second-factor step yields for an account that holds the admin role. */
export type SecondFactorStart =
  /** The account has no MFA grant: no step can be opened (`mfa_grant_required`). */
  | { readonly kind: 'refused' }
  | {
      readonly kind: 'pending';
      readonly stage: 'verify' | 'enroll';
      /** For `verify`, the factors that can complete it; for `enroll`, the factors to set up. */
      readonly factors: readonly SecondFactor[];
      /** The raw `__Host-mfa` token: it appears here once and is never stored. */
      readonly token: string;
      readonly maxAgeSeconds: number;
      /** For the login batch, in order. */
      readonly statements: readonly BatchStatement[];
      /** One of `statements`: it opens the step only while the MFA state read and `onlyIf` still hold. */
      readonly guarded: BatchStatement;
    };

export interface SecondFactorGate {
  begin(input: SecondFactorBeginInput): Promise<SecondFactorStart>;
  /** Ends the pending step this token names (logout). */
  endPending(token: string): Promise<BatchStatement>;
  /** Ends every pending step of the person (password change). */
  revokeAllPending(personId: string): BatchStatement;
  /** One enrolment code for a new admin, for the batch that makes them one (T1.3c). */
  grantEnrolment(personId: string, now: number): Promise<EnrolmentGrant>;
  /** Everything of the person's second factor goes, with the admin role (T1.3c). */
  removeAll(personId: string): readonly BatchStatement[];
  /** A condition: the person's second factor is not in use. */
  notActive(personId: string): BatchStatement;
  /** Which of these people's second factor is in use. */
  activeAmong(personIds: readonly string[]): Promise<ReadonlySet<string>>;
}

export interface EnrolmentGrant {
  /** Shown once, for a face-to-face handover. */
  readonly enrolmentCode: string;
  readonly expiresAt: number;
  readonly statements: readonly BatchStatement[];
}
