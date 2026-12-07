// The access cases of every second-factor route (D-086, T0.5b). The runner adds every refusal it can
// derive from a pending declaration (no cookie, a session cookie, a stale, expired or non-admin step,
// the other purpose); these cases show a live step reaching the handler, which then answers with its
// own refusal (a code that cannot match, a missing factor) or, for the setup routes, success.
import type { RouteAccessCases } from '../../testing/access-matrix.ts';

const junkAssertion = {
  credential: {
    id: 'AAAA',
    rawId: 'AAAA',
    type: 'public-key',
    response: { clientDataJSON: 'AAAA', authenticatorData: 'AAAA', signature: 'AAAA' },
  },
};

const junkRegistration = {
  credential: {
    id: 'AAAA',
    rawId: 'AAAA',
    type: 'public-key',
    response: { clientDataJSON: 'AAAA', attestationObject: 'AAAA' },
  },
};

const wrong = { status: 401, code: 'invalid_credentials' } as const;

export const mfaAccessCases: readonly RouteAccessCases[] = [
  {
    route: 'POST /api/auth/mfa/totp',
    cases: [
      {
        kind: 'pending',
        purpose: 'verify',
        phase: 'active',
        request: { body: { code: '000000' } },
        ...wrong,
      },
    ],
  },
  {
    route: 'POST /api/auth/mfa/passkey/options',
    cases: [{ kind: 'pending', purpose: 'verify', phase: 'active', ...wrong }],
  },
  {
    route: 'POST /api/auth/mfa/passkey',
    cases: [
      {
        kind: 'pending',
        purpose: 'verify',
        phase: 'active',
        request: { body: junkAssertion },
        ...wrong,
      },
    ],
  },
  {
    route: 'POST /api/auth/mfa/code',
    cases: [
      {
        kind: 'pending',
        purpose: 'verify',
        phase: 'active',
        request: { body: { code: 'not a code' } },
        ...wrong,
      },
    ],
  },
  {
    route: 'POST /api/auth/mfa/enroll/totp',
    cases: [{ kind: 'pending', purpose: 'enroll', phase: 'recovering', status: 200 }],
  },
  {
    route: 'POST /api/auth/mfa/enroll/totp/confirm',
    cases: [
      {
        kind: 'pending',
        purpose: 'enroll',
        phase: 'recovering',
        request: { body: { code: '000000' } },
        ...wrong,
      },
    ],
  },
  {
    route: 'POST /api/auth/mfa/enroll/passkey/options',
    cases: [{ kind: 'pending', purpose: 'enroll', phase: 'recovering', status: 200 }],
  },
  {
    route: 'POST /api/auth/mfa/enroll/passkey',
    cases: [
      {
        kind: 'pending',
        purpose: 'enroll',
        phase: 'recovering',
        request: { body: junkRegistration },
        ...wrong,
      },
    ],
  },
  {
    // The peer reset: another admin is a target; anyone else (here a student) is the same 404 as
    // a person who does not exist.
    route: 'POST /api/admin/mfa/reset',
    cases: [
      { kind: 'own', role: 'admin', request: { body: { personId: '{peer}' } }, status: 200 },
      { kind: 'foreign', role: 'admin', request: { body: { personId: '{other}' } } },
    ],
  },
];
