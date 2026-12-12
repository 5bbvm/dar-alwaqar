// The shape of a real-browser WebAuthn vector (D-091), written by `scripts/capture-webauthn-vectors.ts`.
// A strict allowlist: public keys, credential IDs, signatures and client data only. No user agent,
// IP address, time or name. Every byte field is lowercase hex.

/** The authenticators the maintainer captures from (design §8, plan B3 and B4). */
export const VECTOR_LABELS = [
  'apple-icloud',
  'google-gpm-android',
  'windows-hello-rs256',
  'windows-hello-es256',
] as const;
export type VectorLabel = (typeof VECTOR_LABELS)[number];

/** The `AuthenticatorTransport` values a vector may record (WebAuthn L3 §5.8.4). */
export const VECTOR_TRANSPORTS = ['ble', 'hybrid', 'internal', 'nfc', 'smart-card', 'usb'] as const;
export type VectorTransport = (typeof VECTOR_TRANSPORTS)[number];

export interface WebAuthnVector {
  readonly label: VectorLabel;
  readonly rpId: string;
  readonly origin: string;
  /** `pubKeyCredParams` as offered; `windows-hello-rs256` offers RS256 only (plan B3). */
  readonly offeredAlgorithms: readonly number[];
  readonly alg: number;
  readonly credentialId: string;
  /** `user.id`: 16 random bytes standing in for a person ID. */
  readonly userId: string;
  readonly transports: readonly VectorTransport[];
  readonly registration: {
    readonly challenge: string;
    readonly clientDataJSON: string;
    readonly attestationObject: string;
  };
  readonly assertion: {
    readonly challenge: string;
    readonly clientDataJSON: string;
    readonly authenticatorData: string;
    readonly signature: string;
    readonly userHandle: string | null;
  };
}
