// The `enroll` step (T0.5b, design §1.5, R2, R3, R5 S2): set up a TOTP secret and a passkey, both
// required. Each factor is staged on the step (deleted with it), and the request that completes the
// second one activates MFA in the same batch: a marker claims the step for that request only when both
// factors are there, and every activation statement holds only under that marker. Activation keeps
// exactly this step's two factors, issues ten recovery codes, opens the session and deletes every
// other step of the person, and with them any factor staged through them (the enrolment race, §5).
// Every enrol route refuses while MFA is active (rule R3-ii).

import type { z } from '@hono/zod-openapi';
import { fromHex, toBase32, toBase64Url } from '../../../platform/crypto/encoding.ts';
import { randomId } from '../../../platform/crypto/tokens.ts';
import {
  newTotpSecret,
  normaliseTotpCode,
  TOTP,
  verifyTotp,
} from '../../../platform/crypto/totp.ts';
import { AppError } from '../../../platform/http/problem.ts';
import { ALLOWED_ALGORITHMS } from '../../../platform/webauthn/cose.ts';
import { WebAuthnError } from '../../../platform/webauthn/errors.ts';
import { verifyRegistration } from '../../../platform/webauthn/verify.ts';
import {
  type BatchStatement,
  type IssuedSession,
  prepareSecondFactorSession,
} from '../../accounts/index.ts';
import { auditEntry, noticeMarkAtActivation } from '../../audit/index.ts';
import {
  PASSKEY_USER_NAME,
  type PasskeyCreationOptionsSchema,
  type PasskeyRegistrationRequestSchema,
  RECOVERY_CODE_COUNT,
  RP_NAME,
  TOTP_ISSUER,
  type TotpEnrolmentSchema,
  WEBAUTHN_TIMEOUT_MS,
} from '../model.ts';
import { newCodes } from './codes.ts';
import {
  commitGuarded,
  deadStep,
  enforceIpLimit,
  logFailure,
  type MfaRequest,
  requireTotpKey,
  wrongFactor,
} from './common.ts';
import type { MfaContext } from './context.ts';
import { decoded, descriptor, newChallenge, openTotp, sealTotp } from './factors.ts';
import { consumeChallenge } from './verify.ts';

const logStaged = (request: MfaRequest, factor: 'totp' | 'passkey'): void =>
  request.scope.logger.info({
    event: 'auth.mfa_factor_staged',
    personId: request.pending.personId,
    factor,
  });

/** What completing a factor produced: the factor still missing, or active MFA and a session. */
export type EnrolProgress =
  | { readonly kind: 'enrolling'; readonly remaining: readonly ('totp' | 'passkey')[] }
  | {
      readonly kind: 'complete';
      readonly session: IssuedSession;
      /** Shown once, in this response only. */
      readonly recoveryCodes: readonly string[];
    };

/** Refuses while MFA is active (rule R3-ii); a missing MFA state means the step is dead. */
async function requireEnrolling(context: MfaContext, request: MfaRequest): Promise<void> {
  const phase = await context.repo.readPhase(request.pending.personId);
  if (phase === null) {
    logFailure(request, 'step_gone');
    throw deadStep();
  }
  if (phase === 'active') {
    logFailure(request, 'phase_mismatch');
    throw new AppError(403, 'forbidden');
  }
}

/** The `otpauth://` URI: the issuer is the whole label, so no person data reaches the app. */
function otpauthUri(secret: string): string {
  const issuer = encodeURIComponent(TOTP_ISSUER);
  const query = new URLSearchParams({
    secret,
    issuer: TOTP_ISSUER,
    algorithm: 'SHA1',
    digits: String(TOTP.digits),
    period: String(TOTP.periodSeconds),
  });
  return `otpauth://totp/${issuer}?${query.toString()}`;
}

/** Stages a new TOTP secret on the step (replacing one staged before) and returns it once. */
export async function startTotpEnrolment(
  context: MfaContext,
  request: MfaRequest,
): Promise<z.infer<typeof TotpEnrolmentSchema>> {
  await enforceIpLimit(context, request);
  await requireEnrolling(context, request);
  const { personId, pendingKey } = request.pending;
  const secret = newTotpSecret();
  const staged = context.repo.stageTotp(
    randomId(),
    personId,
    pendingKey,
    await sealTotp(context, personId, secret),
    request.now,
  );
  const changes = await commitGuarded(context, request, staged.statements, []);
  if ((changes[staged.statements.indexOf(staged.guarded)] ?? 0) === 0) {
    logFailure(request, 'step_gone');
    throw deadStep();
  }
  const encoded = toBase32(secret);
  return { secret: encoded, uri: otpauthUri(encoded) };
}

/**
 * Confirms the staged TOTP secret with a code from the app. Not charged against the MFA throttle:
 * the caller was just handed this secret, so there is nothing to guess.
 */
export async function confirmTotpEnrolment(
  context: MfaContext,
  request: MfaRequest,
  rawCode: string,
): Promise<EnrolProgress> {
  await enforceIpLimit(context, request);
  await requireEnrolling(context, request);
  const { personId, pendingKey } = request.pending;
  const staged = await context.repo.stagedTotp(pendingKey);
  if (staged === null) {
    logFailure(request, 'no_factor');
    throw wrongFactor();
  }
  // Confirmed already (a retried request): only the activation is attempted again.
  if (staged.confirmedAt !== null) return complete(context, request, null);
  requireTotpKey(context, request, staged.keyId);
  const code = normaliseTotpCode(rawCode);
  const step =
    code === null
      ? null
      : await verifyTotp(
          await openTotp(context, personId, staged),
          code,
          request.now,
          staged.lastUsedStep,
        );
  if (step === null) {
    logFailure(request, code === null ? 'malformed' : 'wrong_code');
    throw wrongFactor();
  }
  const confirm = context.repo.confirmTotp(staged.id, personId, pendingKey, step, request.now);
  return complete(context, request, {
    factor: 'totp',
    statements: [confirm],
    guarded: confirm,
    // A parallel confirm of the same step won the UPDATE: the step lives on, so this one reports
    // progress like a retry instead of killing the client's step.
    lostRace: async () => (await context.repo.stagedTotp(pendingKey))?.confirmedAt != null,
  });
}

// webauthn:L3-7.1-s1 (the creation options: a fresh single-use challenge, the RP, an opaque user ID
// and a constant name, ES256 and RS256, attestation none, a non-discoverable credential, user
// verification required, and every credential already held excluded)
export async function passkeyCreationOptions(
  context: MfaContext,
  request: MfaRequest,
): Promise<z.infer<typeof PasskeyCreationOptionsSchema>> {
  await enforceIpLimit(context, request);
  await requireEnrolling(context, request);
  const { personId, pendingKey } = request.pending;
  const excluded = await context.repo.excludedPasskeys(personId, pendingKey);
  const challenge = newChallenge();
  if ((await context.repo.setChallenge(pendingKey, challenge, request.now)) === 0) {
    logFailure(request, 'step_gone');
    throw deadStep();
  }
  return {
    challenge,
    rp: { id: context.rpId, name: RP_NAME },
    user: {
      id: toBase64Url(fromHex(personId)),
      name: PASSKEY_USER_NAME,
      displayName: PASSKEY_USER_NAME,
    },
    pubKeyCredParams: ALLOWED_ALGORITHMS.map((alg) => ({ type: 'public-key' as const, alg })),
    excludeCredentials: excluded.map(descriptor),
    authenticatorSelection: { residentKey: 'discouraged', userVerification: 'required' },
    attestation: 'none',
    timeout: WEBAUTHN_TIMEOUT_MS,
  };
}

type RegistrationBody = z.infer<typeof PasskeyRegistrationRequestSchema>['credential'];

/** Verifies a registration and stages the passkey on the step. */
export async function registerPasskey(
  context: MfaContext,
  request: MfaRequest,
  credential: RegistrationBody,
): Promise<EnrolProgress> {
  await enforceIpLimit(context, request);
  await requireEnrolling(context, request);
  const { personId, pendingKey } = request.pending;
  // Spent first, so no refusal below leaves it usable (L3-7.1-s8).
  const challenge = await consumeChallenge(context, request);
  if (challenge === null) {
    logFailure(request, 'challenge_invalid');
    throw wrongFactor();
  }
  const rawId = decoded(credential.rawId);
  const clientDataJSON = decoded(credential.response.clientDataJSON);
  const attestationObject = decoded(credential.response.attestationObject);
  if (
    rawId === null ||
    clientDataJSON === null ||
    attestationObject === null ||
    credential.id !== toBase64Url(rawId)
  ) {
    logFailure(request, 'malformed');
    throw wrongFactor();
  }
  let verified: Awaited<ReturnType<typeof verifyRegistration>>;
  try {
    verified = await verifyRegistration({
      challenge,
      origin: context.origin,
      rpId: context.rpId,
      clientDataJSON,
      attestationObject,
      allowedAlgorithms: ALLOWED_ALGORITHMS,
    });
  } catch (error) {
    if (!(error instanceof WebAuthnError)) throw error;
    logFailure(request, 'ceremony_failed', error.code);
    throw wrongFactor();
  }
  const credentialId = toBase64Url(verified.credentialId);
  // The credential in the authenticator data is the one the client named.
  if (credentialId !== credential.rawId) {
    logFailure(request, 'ceremony_failed');
    throw wrongFactor();
  }
  if (await context.repo.credentialIdTaken(credentialId)) {
    logFailure(request, 'credential_taken');
    throw wrongFactor();
  }
  const staged = context.repo.stagePasskey(
    {
      id: randomId(),
      personId,
      credentialId,
      publicKey: toBase64Url(verified.publicKeyBytes),
      alg: verified.alg,
      signCount: verified.signCount,
      transports:
        credential.response.transports === undefined
          ? null
          : JSON.stringify(credential.response.transports),
      backupEligible: verified.backupEligible,
      backedUp: verified.backedUp,
    },
    pendingKey,
    request.now,
  );
  // webauthn:L3-7.1-s29 (the record is stored in the batch below, or the ceremony fails)
  return complete(context, request, {
    factor: 'passkey',
    statements: staged.statements,
    guarded: staged.guarded,
    lostRace: async () => false,
  });
}

/** A factor's statements for the batch, and how to read a guard that changed nothing. */
interface FactorWrite {
  readonly factor: 'totp' | 'passkey';
  readonly statements: readonly BatchStatement[];
  /** Must change a row, unless `lostRace` says a parallel request already wrote the factor. */
  readonly guarded: BatchStatement;
  readonly lostRace: () => Promise<boolean>;
}

/**
 * Commits a factor's statements together with the activation statements (design R2, R5 S2), and says
 * what the step now needs. With no factor (a retried confirm), only the activation is attempted.
 */
async function complete(
  context: MfaContext,
  request: MfaRequest,
  write: FactorWrite | null,
): Promise<EnrolProgress> {
  const factor = write?.statements ?? [];
  const { personId, pendingKey } = request.pending;
  const session = await prepareSecondFactorSession(context.deps, personId, request.now);
  if (session === null) {
    logFailure(request, 'step_gone');
    throw deadStep();
  }
  const codes = await newCodes(context, personId, 'recovery', RECOVERY_CODE_COUNT);
  const requestId = request.scope.trace.requestId;
  const activation = context.repo.activation(
    personId,
    pendingKey,
    requestId,
    request.now,
    codes.rows,
  );
  const statements = [
    ...factor,
    activation.marker,
    ...activation.effects,
    session.insert(context.repo.personOfPending(pendingKey), activation.activated),
    // The admin's notice mark starts at the newest entry (kept if they had one), before this
    // enrolment's own entry, which every admin, them included, then sees (design §3.8).
    noticeMarkAtActivation(personId, request.now, activation.activated),
    auditEntry(
      request.scope,
      {
        action: 'mfa.enrolled',
        actorId: personId,
        subjectId: personId,
        occurredAt: request.now,
        details: { passkeys: 1, totp: true },
      },
      { onlyIf: activation.activated },
    ),
    // Last: every step of the person, once the session exists (the marker is read before this).
    context.repo.endAllPendingWhen(personId, session.exists),
  ];
  const changes = await commitGuarded(context, request, statements, ['sessions.person_id'], true);
  // The marker first: if it holds, the step was live with both factors, whoever wrote them.
  if ((changes[statements.indexOf(activation.marker)] ?? 0) > 0) {
    if (write !== null) logStaged(request, write.factor);
    request.scope.logger.info({ event: 'auth.mfa_enrolled', personId });
    return { kind: 'complete', session: await session.issue(), recoveryCodes: codes.plain };
  }
  if (write !== null) {
    if ((changes[statements.indexOf(write.guarded)] ?? 0) > 0) logStaged(request, write.factor);
    else if (!(await write.lostRace())) {
      logFailure(request, 'step_gone');
      throw deadStep();
    }
  }
  const remaining: ('totp' | 'passkey')[] = [];
  const totp = await context.repo.stagedTotp(pendingKey);
  if (totp?.confirmedAt == null) remaining.push('totp');
  if (!(await context.repo.hasStagedPasskey(pendingKey))) remaining.push('passkey');
  // Nothing missing and still no activation: the step is no longer valid.
  if (remaining.length === 0) {
    logFailure(request, 'step_gone');
    throw deadStep();
  }
  return { kind: 'enrolling', remaining };
}
