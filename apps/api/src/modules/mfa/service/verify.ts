// The `verify` step (T0.5b, design §1.3, R2): a TOTP code or a passkey turns a live verify step into an
// admin session. Each final batch marks the factor with this request's ID, then inserts the session
// with its person taken from a subselect that holds only while the step is live, the factor carries
// this request's mark and MFA is active (and, in accounts, while the account is active and holds the
// admin role). Any race (a replay, a parallel request, a reset, a logout) leaves that subselect NULL,
// and the NOT NULL abort rolls the whole batch back.

import type { z } from '@hono/zod-openapi';
import { fromHex, toBase64Url } from '../../../platform/crypto/encoding.ts';
import { normaliseTotpCode, verifyTotp } from '../../../platform/crypto/totp.ts';
import { WebAuthnError } from '../../../platform/webauthn/errors.ts';
import { verifyAssertion } from '../../../platform/webauthn/verify.ts';
import { type IssuedSession, prepareSecondFactorSession } from '../../accounts/index.ts';
import { auditEntry } from '../../audit/index.ts';
import {
  type PasskeyAssertionRequestSchema,
  type PasskeyRequestOptionsSchema,
  WEBAUTHN_TIMEOUT_MS,
} from '../model.ts';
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
import { chargeAttempt, recordFailurePattern } from './throttle.ts';

/** The session for this person, or a dead step when the account no longer qualifies. */
async function sessionFor(context: MfaContext, request: MfaRequest) {
  const session = await prepareSecondFactorSession(
    context.deps,
    request.pending.personId,
    request.now,
  );
  if (session === null) {
    logFailure(request, 'step_gone');
    throw deadStep();
  }
  return session;
}

/** Signs in with a TOTP code (charged against the MFA throttle first). */
export async function verifyTotpLogin(
  context: MfaContext,
  request: MfaRequest,
  rawCode: string,
): Promise<IssuedSession> {
  await enforceIpLimit(context, request);
  const { personId, pendingKey } = request.pending;
  // Read before the charge, only to refuse an unknown key without charging it (amends D-098).
  const state = await context.repo.readTotpForVerify(personId);
  if (state?.phase === 'active' && state.keyId !== null) {
    requireTotpKey(context, request, state.keyId);
  }
  const charge = await chargeAttempt(context, request);
  const code = normaliseTotpCode(rawCode);
  if (state === null) {
    logFailure(request, 'step_gone');
    throw deadStep();
  }
  // Only active MFA logs in with TOTP; while recovering, only a code is accepted (design R1).
  const stored =
    state.phase === 'active' &&
    state.id !== null &&
    state.keyId !== null &&
    state.iv !== null &&
    state.ciphertext !== null &&
    state.lastUsedStep !== null
      ? {
          id: state.id,
          lastUsedStep: state.lastUsedStep,
          sealed: { keyId: state.keyId, iv: state.iv, ciphertext: state.ciphertext },
        }
      : null;
  let matched: { step: number; secret: Uint8Array } | null = null;
  if (code !== null && stored !== null) {
    const secret = await openTotp(context, personId, stored.sealed);
    const step = await verifyTotp(secret, code, request.now, stored.lastUsedStep);
    if (step !== null) matched = { step, secret };
  }
  if (stored === null || matched === null) {
    logFailure(request, code === null ? 'malformed' : stored === null ? 'no_factor' : 'wrong_code');
    await recordFailurePattern(context, request, charge, 'totp');
    throw wrongFactor();
  }

  const session = await sessionFor(context, request);
  const requestId = request.scope.trace.requestId;
  // A secret sealed under a retiring key is re-sealed under the current one (design §3.6).
  const resealed =
    stored.sealed.keyId === context.totpKeys.current.id
      ? null
      : await sealTotp(context, personId, matched.secret);
  const person = context.repo.personFromTotp(pendingKey, stored.id, requestId, request.now);
  await commitGuarded(
    context,
    request,
    [
      context.repo.markTotpUsed(stored.id, matched.step, requestId, resealed),
      session.insert(person),
      // D-091: a TOTP login is audited, in the batch that opens the session, about the same person.
      auditEntry(
        request.scope,
        {
          action: 'mfa.login_totp',
          actorId: personId,
          subjectId: personId,
          occurredAt: request.now,
          details: {},
        },
        { subject: person },
      ),
      context.repo.resetThrottle(personId, request.now),
      context.repo.revokeAllPending(personId),
    ],
    ['sessions.person_id', 'audit_log.subject_id'],
  );
  request.scope.logger.info({ event: 'auth.mfa_succeeded', personId, factor: 'totp' });
  return session.issue();
}

// webauthn:L3-7.2-s1 (the request options: a fresh single-use challenge, the RP ID, the person's
// confirmed passkeys only, and user verification required)
export async function passkeyRequestOptions(
  context: MfaContext,
  request: MfaRequest,
): Promise<z.infer<typeof PasskeyRequestOptionsSchema>> {
  await enforceIpLimit(context, request);
  const { personId, pendingKey } = request.pending;
  const phase = await context.repo.readPhase(personId);
  const passkeys = phase === 'active' ? await context.repo.confirmedPasskeys(personId) : [];
  // No passkey to offer answers like a wrong factor, as TOTP does without a secret.
  if (passkeys.length === 0) {
    logFailure(request, 'no_factor');
    throw wrongFactor();
  }
  const challenge = newChallenge();
  if ((await context.repo.setChallenge(pendingKey, challenge, request.now)) === 0) {
    logFailure(request, 'step_gone');
    throw deadStep();
  }
  return {
    challenge,
    rpId: context.rpId,
    allowCredentials: passkeys.map(descriptor),
    userVerification: 'required',
    timeout: WEBAUTHN_TIMEOUT_MS,
  };
}

/**
 * Consumes the step's challenge (single use, before verifying; gone even when verification fails) and
 * returns its bytes, or null when there was none, it expired, or another request consumed it first.
 */
export async function consumeChallenge(
  context: MfaContext,
  request: MfaRequest,
): Promise<Uint8Array | null> {
  const { pendingKey } = request.pending;
  const stored = await context.repo.readChallenge(pendingKey);
  if (stored?.challenge == null) return null;
  const consumed = await context.repo.consumeChallenge(pendingKey, stored.challenge, request.now);
  return consumed === 1 ? decoded(stored.challenge) : null;
}

type AssertionBody = z.infer<typeof PasskeyAssertionRequestSchema>['credential'];

/** Signs in with a passkey assertion. Not charged against the MFA throttle (design §1.3). */
export async function verifyPasskeyLogin(
  context: MfaContext,
  request: MfaRequest,
  credential: AssertionBody,
): Promise<IssuedSession> {
  await enforceIpLimit(context, request);
  const { personId, pendingKey } = request.pending;
  // Spent first, so no refusal below leaves it usable (L3-7.2-s11).
  const challenge = await consumeChallenge(context, request);
  if (challenge === null) {
    logFailure(request, 'challenge_invalid');
    throw wrongFactor();
  }
  const rawId = decoded(credential.rawId);
  const clientDataJSON = decoded(credential.response.clientDataJSON);
  const authenticatorData = decoded(credential.response.authenticatorData);
  const signature = decoded(credential.response.signature);
  const userHandle =
    credential.response.userHandle == null ? null : decoded(credential.response.userHandle);
  if (
    rawId === null ||
    clientDataJSON === null ||
    authenticatorData === null ||
    signature === null ||
    (credential.response.userHandle != null && userHandle === null) ||
    credential.id !== toBase64Url(rawId)
  ) {
    logFailure(request, 'malformed');
    throw wrongFactor();
  }
  const passkey = await context.repo.findPasskeyForAssertion(personId, toBase64Url(rawId));
  if (passkey === null) {
    logFailure(request, 'credential_unknown');
    throw wrongFactor();
  }
  let verified: Awaited<ReturnType<typeof verifyAssertion>>;
  try {
    verified = await verifyAssertion({
      challenge,
      origin: context.origin,
      rpId: context.rpId,
      clientDataJSON,
      authenticatorData,
      signature,
      userHandle,
      expectedUserHandle: fromHex(personId),
      credential: {
        publicKeyBytes: decoded(passkey.publicKey) ?? new Uint8Array(),
        signCount: passkey.signCount,
        backupEligible: passkey.backupEligible,
      },
    });
  } catch (error) {
    if (!(error instanceof WebAuthnError)) throw error;
    if (error.code === 'counter_rollback') {
      request.scope.logger.warn({ event: 'auth.passkey_counter_rollback', personId });
    }
    logFailure(request, 'ceremony_failed', error.code);
    throw wrongFactor();
  }

  // webauthn:L3-7.2-s25 (the ceremony succeeds only if the batch below commits)
  const session = await sessionFor(context, request);
  const requestId = request.scope.trace.requestId;
  await commitGuarded(
    context,
    request,
    [
      context.repo.markPasskeyUsed(
        passkey.id,
        verified.signCount,
        verified.backedUp,
        requestId,
        request.now,
      ),
      session.insert(
        context.repo.personFromPasskey(pendingKey, passkey.id, requestId, request.now),
      ),
      context.repo.resetThrottle(personId, request.now),
      context.repo.revokeAllPending(personId),
    ],
    ['sessions.person_id'],
  );
  request.scope.logger.info({ event: 'auth.mfa_succeeded', personId, factor: 'passkey' });
  return session.issue();
}
