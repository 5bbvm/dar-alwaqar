// The single error type the WebAuthn verifier throws (D-091). Every malformed, truncated, oversized or
// otherwise unacceptable input becomes a `WebAuthnError` with a closed code, never another exception,
// so callers can map it to one uniform response and tests can prove nothing else escapes.

export const WEBAUTHN_ERROR_CODES = [
  // Encoding
  'cbor_malformed',
  'cbor_unsupported',
  'cbor_too_large',
  'der_malformed',
  'client_data_malformed',
  'authenticator_data_malformed',
  'attestation_malformed',
  'cose_key_invalid',
  // Ceremony checks
  'type_mismatch',
  'challenge_mismatch',
  'origin_mismatch',
  'cross_origin',
  'rp_id_mismatch',
  'user_not_present',
  'user_not_verified',
  'backup_state_invalid',
  'backup_eligibility_changed',
  'credential_data_missing',
  'credential_data_unexpected',
  'algorithm_not_allowed',
  'credential_id_too_long',
  'user_handle_mismatch',
  'signature_invalid',
  'counter_rollback',
] as const;
export type WebAuthnErrorCode = (typeof WEBAUTHN_ERROR_CODES)[number];

export class WebAuthnError extends Error {
  readonly code: WebAuthnErrorCode;

  constructor(code: WebAuthnErrorCode) {
    super(code);
    this.name = 'WebAuthnError';
    this.code = code;
  }
}
