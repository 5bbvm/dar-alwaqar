// Small pieces shared by the verify and enrol services (T0.5b): sealing a TOTP secret to its person,
// WebAuthn challenges and credential descriptors, and decoding a credential's base64url fields.

import { z } from 'zod';
import { fromBase64Url, toBase64Url } from '../../../platform/crypto/encoding.ts';
import { open, type Sealed, seal } from '../../../platform/crypto/keyring.ts';
import { CHALLENGE_BYTES } from '../model.ts';
import type { StoredDescriptor } from '../repository.ts';
import type { MfaContext } from './context.ts';

/** The AAD that binds a sealed TOTP secret to its person: a ciphertext moved to another row fails. */
const totpAad = (personId: string): string => `mfa.totp.v1|${personId}`;

export const sealTotp = (context: MfaContext, personId: string, secret: Uint8Array) =>
  seal(context.totpKeys, secret, totpAad(personId));

export const openTotp = (context: MfaContext, personId: string, sealed: Sealed) =>
  open(context.totpKeys, sealed, totpAad(personId));

/** A fresh 32-byte challenge, base64url (43 characters, as the column requires). */
export const newChallenge = (): string =>
  toBase64Url(crypto.getRandomValues(new Uint8Array(CHALLENGE_BYTES)));

const Transports = z.array(
  z.enum(['ble', 'cable', 'hybrid', 'internal', 'nfc', 'smart-card', 'usb']),
);

/** A stored credential as `allowCredentials` / `excludeCredentials` want it. */
export function descriptor(stored: StoredDescriptor) {
  const parsed =
    stored.transports === null ? null : Transports.safeParse(JSON.parse(stored.transports));
  return {
    type: 'public-key' as const,
    id: stored.credentialId,
    ...(parsed?.success === true ? { transports: parsed.data } : {}),
  };
}

/** Decodes base64url, or null when malformed. */
export function decoded(value: string): Uint8Array<ArrayBuffer> | null {
  try {
    return fromBase64Url(value);
  } catch {
    return null;
  }
}
