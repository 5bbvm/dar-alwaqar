// Authenticator data (WebAuthn L3 §6.1): rpIdHash (32), flags (1), signCount (4, big-endian), then
// the attested credential data when AT is set (AAGUID 16, credential ID length 2, credential ID, COSE
// key) and an extensions map when ED is set. Nothing may follow: leftover bytes are an error whether ED
// is set or not. The embedded CBOR is read with the prefix decoder, so the parser always knows where
// each part ends.
import { type CborValue, decodeCborPrefix, isCborMap } from './cbor.ts';
import { WebAuthnError } from './errors.ts';

export const FLAGS = {
  UP: 0x01,
  UV: 0x04,
  BE: 0x08,
  BS: 0x10,
  AT: 0x40,
  ED: 0x80,
} as const;

/** The longest credential ID WebAuthn allows (§6.5.1; §7.1 step 25). */
export const MAX_CREDENTIAL_ID_BYTES = 1023;

const HEADER_BYTES = 37;

export interface AttestedCredential {
  readonly aaguid: Uint8Array;
  readonly credentialId: Uint8Array;
  /** The COSE key exactly as received: these bytes are what is stored. */
  readonly publicKeyBytes: Uint8Array;
  readonly publicKey: CborValue;
}

export interface AuthenticatorData {
  readonly rpIdHash: Uint8Array;
  readonly userPresent: boolean;
  readonly userVerified: boolean;
  readonly backupEligible: boolean;
  readonly backedUp: boolean;
  readonly signCount: number;
  readonly attested: AttestedCredential | null;
  readonly extensions: ReadonlyMap<number | string, CborValue> | null;
}

const malformed = (): WebAuthnError => new WebAuthnError('authenticator_data_malformed');

export function parseAuthenticatorData(bytes: Uint8Array): AuthenticatorData {
  if (bytes.length < HEADER_BYTES) throw malformed();
  const flags = bytes[32] ?? 0;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const signCount = view.getUint32(33);
  let offset = HEADER_BYTES;

  let attested: AttestedCredential | null = null;
  if ((flags & FLAGS.AT) !== 0) {
    if (bytes.length < offset + 18) throw malformed();
    const aaguid = bytes.slice(offset, offset + 16);
    const idLength = view.getUint16(offset + 16);
    offset += 18;
    // webauthn:L3-7.1-s25 (the credential ID is at most 1023 bytes)
    if (idLength === 0) throw malformed();
    if (idLength > MAX_CREDENTIAL_ID_BYTES) throw new WebAuthnError('credential_id_too_long');
    if (bytes.length < offset + idLength) throw malformed();
    const credentialId = bytes.slice(offset, offset + idLength);
    offset += idLength;
    const key = decodeWrapped(bytes, offset);
    attested = {
      aaguid,
      credentialId,
      publicKeyBytes: bytes.slice(offset, key.end),
      publicKey: key.value,
    };
    offset = key.end;
  }

  let extensions: ReadonlyMap<number | string, CborValue> | null = null;
  if ((flags & FLAGS.ED) !== 0) {
    const decoded = decodeWrapped(bytes, offset);
    if (!isCborMap(decoded.value)) throw malformed();
    extensions = decoded.value;
    offset = decoded.end;
  }
  if (offset !== bytes.length) throw malformed();

  return {
    rpIdHash: bytes.slice(0, 32),
    userPresent: (flags & FLAGS.UP) !== 0,
    userVerified: (flags & FLAGS.UV) !== 0,
    backupEligible: (flags & FLAGS.BE) !== 0,
    backedUp: (flags & FLAGS.BS) !== 0,
    signCount,
    attested,
    extensions,
  };
}

/** The prefix decoder, with "nothing there" reported as malformed authenticator data. */
function decodeWrapped(bytes: Uint8Array, offset: number) {
  if (offset >= bytes.length) throw malformed();
  return decodeCborPrefix(bytes, offset);
}
