// Stable error codes of the API's problem+json responses (D-060). The web app maps each code to an
// Arabic message, so a code is never renamed or reused; new codes are added at the end.
export const PROBLEM_CODES = [
  'malformed_request',
  'validation_failed',
  'not_found',
  'payload_too_large',
  'unsupported_media_type',
  'internal_error',
] as const;

export type ProblemCode = (typeof PROBLEM_CODES)[number];
