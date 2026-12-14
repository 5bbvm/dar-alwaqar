// The WebAuthn wire format (T0.7b, D-098): the server's options JSON to the browser's options, and
// the browser's credential back to the server's strict JSON. Every option is passed through as
// sent: only the base64url fields are decoded, and nothing is added, dropped or relaxed (checklist
// L3-7.1-s2, L3-7.2-s2). The credential JSON is built field by field, because the server refuses
// any member it does not know.
import type {
  PasskeyAssertionJson,
  PasskeyCreationOptionsJson,
  PasskeyRegistrationJson,
  PasskeyRequestOptionsJson,
} from '../../../../platform/api/client.ts';

/** base64url (no padding) to bytes. Throws on anything that is not base64url. */
export function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]*$/.test(value)) throw new Error('not base64url');
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** Bytes to base64url without padding. */
export function toBase64Url(value: ArrayBuffer | ArrayBufferView): string {
  const bytes =
    value instanceof ArrayBuffer
      ? new Uint8Array(value)
      : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

type Descriptor = PasskeyRequestOptionsJson['allowCredentials'][number];

const descriptor = (item: Descriptor): PublicKeyCredentialDescriptor => ({
  type: item.type,
  id: fromBase64Url(item.id),
  // Passed through as sent; the DOM type lists fewer transports than browsers report.
  ...(item.transports === undefined
    ? {}
    : { transports: [...item.transports] as AuthenticatorTransport[] }),
});

/** The sign-in options, as sent, with the challenge and credential IDs decoded. */
export function requestOptions(json: PasskeyRequestOptionsJson): PublicKeyCredentialRequestOptions {
  return {
    challenge: fromBase64Url(json.challenge),
    rpId: json.rpId,
    allowCredentials: json.allowCredentials.map(descriptor),
    userVerification: json.userVerification,
    timeout: json.timeout,
  };
}

/** The registration options, as sent, with the challenge, user ID and credential IDs decoded. */
export function creationOptions(
  json: PasskeyCreationOptionsJson,
): PublicKeyCredentialCreationOptions {
  return {
    challenge: fromBase64Url(json.challenge),
    rp: { id: json.rp.id, name: json.rp.name },
    user: {
      id: fromBase64Url(json.user.id),
      name: json.user.name,
      displayName: json.user.displayName,
    },
    pubKeyCredParams: json.pubKeyCredParams.map((param) => ({ type: param.type, alg: param.alg })),
    excludeCredentials: json.excludeCredentials.map(descriptor),
    authenticatorSelection: {
      residentKey: json.authenticatorSelection.residentKey,
      userVerification: json.authenticatorSelection.userVerification,
    },
    attestation: json.attestation,
    timeout: json.timeout,
  };
}

const TRANSPORTS: ReadonlySet<string> = new Set([
  'ble',
  'cable',
  'hybrid',
  'internal',
  'nfc',
  'smart-card',
  'usb',
]);
type Transport = NonNullable<PasskeyRegistrationJson['response']['transports']>[number];
const isTransport = (value: string): value is Transport => TRANSPORTS.has(value);

type Attachment = 'platform' | 'cross-platform' | null;
const attachment = (value: string | null | undefined): Attachment =>
  value === 'platform' || value === 'cross-platform' ? value : null;

/** What the codec reads from a created credential (a `PublicKeyCredential` in a browser). */
export interface CreatedCredential {
  readonly id: string;
  readonly rawId: ArrayBuffer;
  readonly authenticatorAttachment?: string | null;
  readonly response: {
    readonly clientDataJSON: ArrayBuffer;
    readonly attestationObject: ArrayBuffer;
    readonly getTransports?: () => string[];
  };
}

/** What the codec reads from an assertion. */
export interface AssertedCredential {
  readonly id: string;
  readonly rawId: ArrayBuffer;
  readonly authenticatorAttachment?: string | null;
  readonly response: {
    readonly clientDataJSON: ArrayBuffer;
    readonly authenticatorData: ArrayBuffer;
    readonly signature: ArrayBuffer;
    readonly userHandle: ArrayBuffer | null;
  };
}

/** The registration as the server reads it; extension results are always empty (none asked). */
export function registrationJson(credential: CreatedCredential): PasskeyRegistrationJson {
  const transports = (credential.response.getTransports?.() ?? []).filter(isTransport).slice(0, 8);
  return {
    id: credential.id,
    rawId: toBase64Url(credential.rawId),
    type: 'public-key',
    authenticatorAttachment: attachment(credential.authenticatorAttachment),
    clientExtensionResults: {},
    response: {
      clientDataJSON: toBase64Url(credential.response.clientDataJSON),
      attestationObject: toBase64Url(credential.response.attestationObject),
      transports,
    },
  };
}

/** The assertion as the server reads it. */
export function assertionJson(credential: AssertedCredential): PasskeyAssertionJson {
  const { userHandle } = credential.response;
  return {
    id: credential.id,
    rawId: toBase64Url(credential.rawId),
    type: 'public-key',
    authenticatorAttachment: attachment(credential.authenticatorAttachment),
    clientExtensionResults: {},
    response: {
      clientDataJSON: toBase64Url(credential.response.clientDataJSON),
      authenticatorData: toBase64Url(credential.response.authenticatorData),
      signature: toBase64Url(credential.response.signature),
      userHandle: userHandle === null ? null : toBase64Url(userHandle),
    },
  };
}
