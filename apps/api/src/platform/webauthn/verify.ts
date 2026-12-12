// Our own WebAuthn verifier (D-091): registration (WebAuthn L3 §7.1) and assertion (§7.2), ES256 and
// RS256 only, every primitive from WebCrypto. Each step this file performs carries a marker comment
// `webauthn:L3-7.x-sN`; docs/security/webauthn-checklist.md maps every step of both procedures to its
// marker and test, or to the reason it is skipped. Steps that need the database (credential lookup,
// duplicate check, storing and updating the record) are marked where they happen, in the mfa module.
//
// Policy: user verification is always required; any attestation format is accepted and its statement
// ignored (equivalent to `none`, design R4); cross-origin and top-origin use are never expected.
import { timingSafeEqual, timingSafeEqualText } from '../crypto/compare.ts';
import { toBase64Url } from '../crypto/encoding.ts';
import { type AuthenticatorData, parseAuthenticatorData } from './authenticator-data.ts';
import { decodeCbor, isCborBytes, isCborMap } from './cbor.ts';
import { parseClientData } from './client-data.ts';
import {
  ALLOWED_ALGORITHMS,
  COSE_ALG,
  type CoseAlgorithm,
  importCoseKey,
  importStoredCoseKey,
  type PublicKey,
} from './cose.ts';
import { derToP1363 } from './der.ts';
import { WebAuthnError } from './errors.ts';

const encoder = new TextEncoder();
/** WebAuthn asks for at least 16 random bytes; this server issues 32. */
export const MIN_CHALLENGE_BYTES = 16;

/** What both ceremonies expect from the Relying Party's side. */
export interface Expectation {
  /** The challenge this server issued for this ceremony (already consumed, single use). */
  readonly challenge: Uint8Array;
  /** The one origin accepted: `APP_ORIGIN` exactly. */
  readonly origin: string;
  /** The RP ID: the exact host of `APP_ORIGIN`. */
  readonly rpId: string;
}

export interface RegistrationInput extends Expectation {
  readonly clientDataJSON: Uint8Array;
  readonly attestationObject: Uint8Array;
  /** The algorithms offered in `pubKeyCredParams`. */
  readonly allowedAlgorithms?: readonly CoseAlgorithm[];
}

export interface VerifiedRegistration {
  readonly credentialId: Uint8Array;
  /** The COSE key bytes, to store and to verify later assertions with. */
  readonly publicKeyBytes: Uint8Array;
  readonly alg: CoseAlgorithm;
  readonly signCount: number;
  readonly backupEligible: boolean;
  readonly backedUp: boolean;
  readonly aaguid: Uint8Array;
  /** The attestation format the client declared (accepted and ignored). */
  readonly fmt: string;
}

export interface StoredCredential {
  readonly publicKeyBytes: Uint8Array;
  readonly signCount: number;
  readonly backupEligible: boolean;
}

export interface AssertionInput extends Expectation {
  readonly clientDataJSON: Uint8Array;
  readonly authenticatorData: Uint8Array;
  readonly signature: Uint8Array;
  /** `response.userHandle`, when the client sent one. */
  readonly userHandle: Uint8Array | null;
  /** The user handle of the account being authenticated: the 16 raw bytes of the person ID. */
  readonly expectedUserHandle: Uint8Array;
  readonly credential: StoredCredential;
}

export interface VerifiedAssertion {
  readonly signCount: number;
  readonly backedUp: boolean;
}

/** The checks shared by both ceremonies on clientDataJSON (§7.1 steps 5–11, §7.2 steps 8–14). */
function checkClientData(
  bytes: Uint8Array,
  expectedType: 'webauthn.create' | 'webauthn.get',
  expectation: Expectation,
): void {
  // webauthn:L3-7.1-s5 webauthn:L3-7.1-s6 webauthn:L3-7.2-s8 webauthn:L3-7.2-s9
  const client = parseClientData(bytes);
  // webauthn:L3-7.1-s7 webauthn:L3-7.2-s10
  if (client.type !== expectedType) throw new WebAuthnError('type_mismatch');
  // webauthn:L3-7.1-s8 webauthn:L3-7.2-s11. A challenge shorter than 16 bytes is a caller bug: refused.
  if (expectation.challenge.length < MIN_CHALLENGE_BYTES) {
    throw new WebAuthnError('challenge_mismatch');
  }
  if (!timingSafeEqualText(client.challenge, toBase64Url(expectation.challenge))) {
    throw new WebAuthnError('challenge_mismatch');
  }
  // webauthn:L3-7.1-s9 webauthn:L3-7.2-s12
  if (client.origin !== expectation.origin) throw new WebAuthnError('origin_mismatch');
  // webauthn:L3-7.1-s10 webauthn:L3-7.2-s13 (we never expect use inside a cross-origin iframe)
  if (client.crossOrigin === true) throw new WebAuthnError('cross_origin');
  // webauthn:L3-7.1-s11 webauthn:L3-7.2-s14
  if (client.topOrigin !== undefined) throw new WebAuthnError('cross_origin');
}

async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
}

/** The checks shared by both ceremonies on the authenticator data's header. */
async function checkAuthenticatorFlags(data: AuthenticatorData, rpId: string): Promise<void> {
  // webauthn:L3-7.1-s14 webauthn:L3-7.2-s15
  const expected = await sha256(encoder.encode(rpId));
  if (!timingSafeEqual(data.rpIdHash, expected)) throw new WebAuthnError('rp_id_mismatch');
  // webauthn:L3-7.1-s15 webauthn:L3-7.2-s16
  if (!data.userPresent) throw new WebAuthnError('user_not_present');
  // webauthn:L3-7.1-s16 webauthn:L3-7.2-s17 (user verification is always required)
  if (!data.userVerified) throw new WebAuthnError('user_not_verified');
  // webauthn:L3-7.1-s17 webauthn:L3-7.2-s18
  if (data.backedUp && !data.backupEligible) throw new WebAuthnError('backup_state_invalid');
}

/** Verifies a registration ceremony's response (WebAuthn L3 §7.1). */
export async function verifyRegistration(input: RegistrationInput): Promise<VerifiedRegistration> {
  checkClientData(input.clientDataJSON, 'webauthn.create', input);
  // Step 12 (hashing clientDataJSON) is skipped: only attestation statements sign over that hash at
  // registration, and they are ignored by policy.

  // webauthn:L3-7.1-s13
  const attestation = decodeCbor(input.attestationObject);
  if (!isCborMap(attestation)) throw new WebAuthnError('attestation_malformed');
  const fmt = attestation.get('fmt');
  const authDataBytes = attestation.get('authData');
  const attStmt = attestation.get('attStmt');
  if (typeof fmt !== 'string' || !isCborBytes(authDataBytes) || attStmt === undefined) {
    throw new WebAuthnError('attestation_malformed');
  }
  if (!isCborMap(attStmt)) throw new WebAuthnError('attestation_malformed');
  const data = parseAuthenticatorData(authDataBytes);

  await checkAuthenticatorFlags(data, input.rpId);
  // Steps 18 and 19 (optional BE and BS policy) are skipped: both flags are recorded, not used as policy.
  const attested = data.attested;
  if (attested === null) throw new WebAuthnError('credential_data_missing');

  // webauthn:L3-7.1-s20
  const allowed = input.allowedAlgorithms ?? ALLOWED_ALGORITHMS;
  const key = await importCoseKey(attested.publicKey);
  if (!allowed.includes(key.alg)) throw new WebAuthnError('algorithm_not_allowed');

  // Steps 21–24 (attestation format, statement, trust anchors, trustworthiness) are skipped by
  // policy: any `fmt` is accepted and `attStmt` ignored, which is equivalent to `none` (design R4).
  // Step 25 is enforced by the authenticator-data parser; 26, 27 and 29 by the mfa repository.
  // webauthn:L3-7.1-s28 (extension outputs are parsed and ignored; none are requested)

  return {
    credentialId: attested.credentialId,
    publicKeyBytes: attested.publicKeyBytes,
    alg: key.alg,
    signCount: data.signCount,
    backupEligible: data.backupEligible,
    backedUp: data.backedUp,
    aaguid: attested.aaguid,
    fmt,
  };
}

async function verifySignature(
  key: PublicKey,
  signature: Uint8Array,
  signed: Uint8Array<ArrayBuffer>,
): Promise<boolean> {
  if (key.alg === COSE_ALG.ES256) {
    return crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key.key,
      derToP1363(signature),
      signed,
    );
  }
  return crypto.subtle.verify(
    { name: 'RSASSA-PKCS1-v1_5' },
    key.key,
    signature as Uint8Array<ArrayBuffer>,
    signed,
  );
}

/** Verifies an authentication assertion (WebAuthn L3 §7.2) against a stored credential. */
export async function verifyAssertion(input: AssertionInput): Promise<VerifiedAssertion> {
  // webauthn:L3-7.2-s6 (the user is identified by the pending row; a user handle, when present, must
  // be this account's)
  if (input.userHandle !== null && !timingSafeEqual(input.userHandle, input.expectedUserHandle)) {
    throw new WebAuthnError('user_handle_mismatch');
  }
  // webauthn:L3-7.2-s7
  const { clientDataJSON, authenticatorData, signature } = input;
  checkClientData(clientDataJSON, 'webauthn.get', input);
  const data = parseAuthenticatorData(authenticatorData);
  if (data.attested !== null) throw new WebAuthnError('credential_data_unexpected');
  await checkAuthenticatorFlags(data, input.rpId);
  // webauthn:L3-7.2-s19 (backup eligibility is fixed at registration and must not change)
  if (data.backupEligible !== input.credential.backupEligible) {
    throw new WebAuthnError('backup_eligibility_changed');
  }

  // webauthn:L3-7.2-s20
  const hash = await sha256(clientDataJSON);
  // webauthn:L3-7.2-s21 (over the exact bytes received)
  const signed = new Uint8Array(authenticatorData.length + hash.length);
  signed.set(authenticatorData, 0);
  signed.set(hash, authenticatorData.length);
  const key = await importStoredCoseKey(input.credential.publicKeyBytes);
  let valid: boolean;
  try {
    valid = await verifySignature(key, signature, signed);
  } catch (error) {
    if (error instanceof WebAuthnError) throw error;
    valid = false;
  }
  if (!valid) throw new WebAuthnError('signature_invalid');

  // webauthn:L3-7.2-s22 (a counter that does not move forward is refused as a possible clone; two
  // zero counters are accepted, because synced passkeys keep zero)
  const stored = input.credential.signCount;
  if ((data.signCount !== 0 || stored !== 0) && data.signCount <= stored) {
    throw new WebAuthnError('counter_rollback');
  }
  // webauthn:L3-7.2-s23 (extension outputs are parsed and ignored; none are requested)
  return { signCount: data.signCount, backedUp: data.backedUp };
}
