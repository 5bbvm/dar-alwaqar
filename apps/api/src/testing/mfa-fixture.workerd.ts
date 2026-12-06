// Helpers for the second-factor tests (T0.5b): an admin taken through first enrolment by the real
// routes, TOTP codes from the secret the app handed out, WebAuthn request bodies from the software
// authenticator, and direct reads of the MFA tables. Synthetic data only.
import { z } from 'zod';
import { fromBase64Url, toBase64Url } from '../platform/crypto/encoding.ts';
import { hotp, totpStep } from '../platform/crypto/totp.ts';
import type { Database } from '../platform/db/database.ts';
import { sql } from '../platform/db/sql.ts';
import type { Fixture } from './accounts-fixture.workerd.ts';
import { PASSWORD } from './accounts-fixture.workerd.ts';
import { TEST_APP_ORIGIN } from './deps.ts';
import { pendingTokenFrom, type SeededAccount, seedMfaState, send, tokenFrom } from './harness.ts';
import {
  type AssertionOptions,
  createSoftAuthenticator,
  type RegistrationOptions,
  type SoftAuthenticator,
} from './webauthn-authenticator.ts';

export const RP_ID = new URL(TEST_APP_ORIGIN).hostname;

/** The base32 secret the app shows, decoded (RFC 4648, no padding). */
export function base32Decode(value: string): Uint8Array<ArrayBuffer> {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let buffer = 0;
  const out: number[] = [];
  for (const char of value) {
    buffer = ((buffer << 5) | alphabet.indexOf(char)) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((buffer >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Uint8Array.from(out);
}

/** The TOTP code for a step offset from now (0 = the current step). */
export async function totpCode(secret: Uint8Array, offset = 0, now = Date.now()): Promise<string> {
  return hotp(secret, totpStep(now) + offset);
}

/** A step's challenge from options the app returned. */
export const challengeOf = (options: { challenge: string }): Uint8Array =>
  fromBase64Url(options.challenge);

export async function registrationBody(
  authenticator: SoftAuthenticator,
  challenge: Uint8Array,
  overrides: Partial<RegistrationOptions> = {},
) {
  const registration = await authenticator.register({
    challenge,
    origin: TEST_APP_ORIGIN,
    rpId: RP_ID,
    ...overrides,
  });
  const id = toBase64Url(authenticator.credentialId);
  return {
    credential: {
      id,
      rawId: id,
      type: 'public-key',
      response: {
        clientDataJSON: toBase64Url(registration.clientDataJSON),
        attestationObject: toBase64Url(registration.attestationObject),
        transports: ['internal'],
      },
    },
  };
}

export async function assertionBody(
  authenticator: SoftAuthenticator,
  challenge: Uint8Array,
  overrides: Partial<AssertionOptions> = {},
) {
  const assertion = await authenticator.assert({
    challenge,
    origin: TEST_APP_ORIGIN,
    rpId: RP_ID,
    ...overrides,
  });
  const id = toBase64Url(authenticator.credentialId);
  return {
    credential: {
      id,
      rawId: id,
      type: 'public-key',
      response: {
        clientDataJSON: toBase64Url(assertion.clientDataJSON),
        authenticatorData: toBase64Url(assertion.authenticatorData),
        signature: toBase64Url(assertion.signature),
        userHandle: assertion.userHandle === null ? null : toBase64Url(assertion.userHandle),
      },
    },
  };
}

const json = async (response: Response): Promise<Record<string, unknown>> =>
  (await response.json()) as Record<string, unknown>;

/** An admin who has finished first enrolment, with what a real admin would hold. */
export interface EnrolledAdmin {
  readonly account: SeededAccount;
  readonly secret: Uint8Array<ArrayBuffer>;
  readonly authenticator: SoftAuthenticator;
  readonly recoveryCodes: readonly string[];
  /** The session the enrolment opened. */
  readonly token: string;
  /** The TOTP step the enrolment's confirm used: a login needs a later one. */
  readonly confirmedStep: number;
}

/** A bootstrapped admin: the maintenance grant (first enrolment) and the forced password change. */
export async function bootstrappedAdmin(fx: Fixture): Promise<SeededAccount> {
  const account = await fx.account({ roles: ['admin'], mustChangePassword: true });
  await seedMfaState(fx.db, account.personId, 'awaiting_first_enrolment');
  return account;
}

/** Signs in with the password and returns the step's token (expects a 202). */
export async function openStep(fx: Fixture, account: SeededAccount): Promise<string> {
  const response = await fx.login(account.loginCode, PASSWORD);
  const token = pendingTokenFrom(response);
  if (response.status !== 202 || token === null) {
    throw new Error(`expected a second-factor step, got ${response.status}`);
  }
  return token;
}

/** Stages and confirms TOTP on an enrol step; returns the secret and the step used. */
export async function enrolTotp(
  fx: Fixture,
  pendingToken: string,
): Promise<{ secret: Uint8Array<ArrayBuffer>; step: number; response: Response }> {
  const started = await send(fx.app, '/api/auth/mfa/enroll/totp', {
    method: 'POST',
    pendingToken,
  });
  if (started.status !== 200) throw new Error(`enroll/totp gave ${started.status}`);
  const secret = base32Decode(String((await json(started))['secret']));
  const step = totpStep(Date.now());
  const response = await send(fx.app, '/api/auth/mfa/enroll/totp/confirm', {
    body: { code: await hotp(secret, step) },
    pendingToken,
  });
  return { secret, step, response };
}

/** Registers a passkey on an enrol step. */
export async function enrolPasskey(
  fx: Fixture,
  pendingToken: string,
  authenticator: SoftAuthenticator,
): Promise<Response> {
  const options = await send(fx.app, '/api/auth/mfa/enroll/passkey/options', {
    method: 'POST',
    pendingToken,
  });
  if (options.status !== 200) throw new Error(`enroll/passkey/options gave ${options.status}`);
  const challenge = challengeOf((await json(options)) as { challenge: string });
  return send(fx.app, '/api/auth/mfa/enroll/passkey', {
    body: await registrationBody(authenticator, challenge),
    pendingToken,
  });
}

/** Takes a bootstrapped admin through first enrolment by the real routes. */
export async function enrolledAdmin(fx: Fixture, alg: -7 | -257 = -7): Promise<EnrolledAdmin> {
  const account = await bootstrappedAdmin(fx);
  const pendingToken = await openStep(fx, account);
  const authenticator = await createSoftAuthenticator(alg);
  const totp = await enrolTotp(fx, pendingToken);
  const completed = await enrolPasskey(fx, pendingToken, authenticator);
  const body = await json(completed);
  const token = tokenFrom(completed);
  if (completed.status !== 200 || body['stage'] !== 'complete' || token === null) {
    throw new Error(`enrolment did not complete: ${completed.status} ${JSON.stringify(body)}`);
  }
  return {
    account,
    secret: totp.secret,
    authenticator,
    recoveryCodes: body['recoveryCodes'] as string[],
    token,
    confirmedStep: totp.step,
  };
}

// ---- Reads ----

const Count = z.object({ n: z.number() });

export async function countRows(
  db: Database,
  table: 'sessions' | 'mfa_pending' | 'mfa_totp' | 'mfa_passkeys' | 'mfa_codes' | 'audit_log',
  personId: string,
): Promise<number> {
  const statements = {
    sessions: sql`SELECT count(*) AS n FROM sessions WHERE person_id = ${personId}`,
    mfa_pending: sql`SELECT count(*) AS n FROM mfa_pending WHERE person_id = ${personId}`,
    mfa_totp: sql`SELECT count(*) AS n FROM mfa_totp WHERE person_id = ${personId}`,
    mfa_passkeys: sql`SELECT count(*) AS n FROM mfa_passkeys WHERE person_id = ${personId}`,
    mfa_codes: sql`SELECT count(*) AS n FROM mfa_codes WHERE person_id = ${personId}`,
    audit_log: sql`SELECT count(*) AS n FROM audit_log WHERE subject_id = ${personId}`,
  };
  return (await db.first(statements[table], Count))?.n ?? -1;
}

const AuditRow = z.object({
  action: z.string(),
  actor_id: z.string().nullable(),
  details: z.string(),
});

export const auditOf = (db: Database, personId: string) =>
  db.all(
    sql`SELECT action, actor_id, details FROM audit_log WHERE subject_id = ${personId} ORDER BY id`,
    AuditRow,
  );

const StateRow = z.object({
  phase: z.string(),
  activated_at: z.number().nullable(),
  consecutive_failures: z.number(),
  delay_until: z.number(),
  window_failures: z.number(),
  alerted_at: z.number().nullable(),
});

export const mfaStateOf = (db: Database, personId: string) =>
  db.first(
    sql`SELECT phase, activated_at, consecutive_failures, delay_until, window_failures, alerted_at
        FROM mfa_state WHERE person_id = ${personId}`,
    StateRow,
  );

/** Lifts the person's MFA delay without touching the counters. */
export const clearMfaDelay = (db: Database, personId: string) =>
  db.run(sql`UPDATE mfa_state SET delay_until = 0 WHERE person_id = ${personId}`);
