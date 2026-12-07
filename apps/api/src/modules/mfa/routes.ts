// The second-factor endpoints (T0.5b, design §1.3–§1.5). Each one is reachable only with a live
// pending step of its purpose (`access: { pending }`), after the CSRF check. Handlers stay thin: the
// per-IP limit, the throttle and every check live in the services. Nothing here may be cached, and a
// dead step clears its cookie. A completed factor swaps the cookies: the session is set and the step
// cleared, as two `Set-Cookie` headers.
import type { z } from '@hono/zod-openapi';
import { requirePrincipal, sessionCookie } from '../../platform/http/auth.ts';
import { defineRoute } from '../../platform/http/define-route.ts';
import { ownershipPolicy } from '../../platform/http/ownership.ts';
import {
  clearedPendingCookie,
  pendingCookie,
  requirePending,
} from '../../platform/http/pending.ts';
import { AppError } from '../../platform/http/problem.ts';
import type { ApiApp, ApiModule } from '../../platform/http/types.ts';
import {
  EnrolProgressSchema,
  EnrolStepSchema,
  MfaCodeRequestSchema,
  PasskeyAssertionRequestSchema,
  PasskeyCreationOptionsSchema,
  PasskeyRegistrationRequestSchema,
  PasskeyRequestOptionsSchema,
  PeerResetRequestSchema,
  PeerResetSchema,
  SignedInUserSchema,
  TotpCodeRequestSchema,
  TotpEnrolmentSchema,
} from './model.ts';
import { useCode } from './service/codes.ts';
import type { MfaRequest } from './service/common.ts';
import { createMfaContext, type MfaContext } from './service/context.ts';
import {
  confirmTotpEnrolment,
  type EnrolProgress,
  passkeyCreationOptions,
  registerPasskey,
  startTotpEnrolment,
} from './service/enroll.ts';
import { peerReset } from './service/reset.ts';
import { passkeyRequestOptions, verifyPasskeyLogin, verifyTotpLogin } from './service/verify.ts';

/** Five minutes, as for a password change (D-040); restated, because a model imports no other module. */
const PEER_RESET_REAUTH_MS = 5 * 60_000;

const json = <T extends z.ZodType>(description: string, schema: T) =>
  ({ description, content: { 'application/json': { schema } } }) as const;

const body = <T extends z.ZodType>(schema: T) =>
  ({ required: true, content: { 'application/json': { schema } } }) as const;

const signedIn = {
  200: json(
    'The second factor was right: the session cookie is set and the step cookie cleared.',
    SignedInUserSchema,
  ),
} as const;

const progress = {
  200: json(
    'The factor was set up. Either the other factor is still needed, or MFA is now active: then the session cookie is set, the step cookie cleared, and the recovery codes are shown, once.',
    EnrolProgressSchema,
  ),
} as const;

export const totpRoute = defineRoute({
  method: 'post',
  path: '/api/auth/mfa/totp',
  access: { pending: 'verify' },
  summary: 'Complete the second factor with a code from the authenticator app',
  request: { body: body(TotpCodeRequestSchema) },
  responses: signedIn,
});

export const passkeyOptionsRoute = defineRoute({
  method: 'post',
  path: '/api/auth/mfa/passkey/options',
  access: { pending: 'verify' },
  summary: 'Start a passkey sign-in: a single-use challenge and the allowed credentials',
  responses: { 200: json('The WebAuthn request options', PasskeyRequestOptionsSchema) },
});

export const passkeyRoute = defineRoute({
  method: 'post',
  path: '/api/auth/mfa/passkey',
  access: { pending: 'verify' },
  summary: 'Complete the second factor with a passkey',
  request: { body: body(PasskeyAssertionRequestSchema) },
  responses: signedIn,
});

export const codeRoute = defineRoute({
  method: 'post',
  path: '/api/auth/mfa/code',
  access: { pending: 'verify' },
  summary:
    'Use a recovery code (or an enrolment code from a peer reset): every factor and session ends and an enrolment step opens',
  request: { body: body(MfaCodeRequestSchema) },
  responses: {
    202: json('An enrolment step was opened and its cookie set. No session yet.', EnrolStepSchema),
  },
});

export const enrolTotpRoute = defineRoute({
  method: 'post',
  path: '/api/auth/mfa/enroll/totp',
  access: { pending: 'enroll' },
  summary: 'Start setting up the authenticator app: a new secret, shown once',
  responses: { 200: json('The secret and its otpauth URI', TotpEnrolmentSchema) },
});

export const enrolTotpConfirmRoute = defineRoute({
  method: 'post',
  path: '/api/auth/mfa/enroll/totp/confirm',
  access: { pending: 'enroll' },
  summary: 'Confirm the authenticator app with one of its codes',
  request: { body: body(TotpCodeRequestSchema) },
  responses: progress,
});

export const enrolPasskeyOptionsRoute = defineRoute({
  method: 'post',
  path: '/api/auth/mfa/enroll/passkey/options',
  access: { pending: 'enroll' },
  summary: 'Start registering a passkey: the WebAuthn creation options',
  responses: { 200: json('The WebAuthn creation options', PasskeyCreationOptionsSchema) },
});

export const enrolPasskeyRoute = defineRoute({
  method: 'post',
  path: '/api/auth/mfa/enroll/passkey',
  access: { pending: 'enroll' },
  summary: 'Register the passkey',
  request: { body: body(PasskeyRegistrationRequestSchema) },
  responses: progress,
});

/**
 * The peer reset (D-039.4): another admin's MFA, never the caller's own. The target is a resource
 * named in the body, so the route declares a policy: `mfa.peer-admin`, enforced inside the batch by
 * the guarded audit subject (an active admin other than the caller), and refused with the same 404
 * whatever the reason.
 */
export const peerResetRoute = defineRoute({
  method: 'post',
  path: '/api/admin/mfa/reset',
  access: {
    roles: ['admin'],
    ownership: ownershipPolicy('mfa.peer-admin'),
    reauthWithinMs: PEER_RESET_REAUTH_MS,
  },
  summary: "Reset another admin's second factor and issue a one-time enrolment code",
  request: { body: body(PeerResetRequestSchema) },
  responses: {
    200: json(
      'Reset: every session, step, factor and code of the admin ended. The enrolment code is shown once, for a face-to-face handover.',
      PeerResetSchema,
    ),
  },
});

type RouteContext = Parameters<Parameters<ApiApp['openapi']>[1]>[0];

/** The client address Cloudflare sets; null when absent (local development only). */
const clientIp = (c: RouteContext): string | null => c.req.header('cf-connecting-ip') ?? null;

/**
 * Runs a second-factor request: no caching, and a dead step (401 `unauthenticated`) clears the step
 * cookie. A wrong code (`invalid_credentials`) keeps the step.
 */
async function inStep<T>(c: RouteContext, work: (request: MfaRequest) => Promise<T>): Promise<T> {
  c.header('Cache-Control', 'no-store');
  try {
    return await work({
      scope: c.var.scope,
      pending: requirePending(c),
      ip: clientIp(c),
      now: Date.now(),
    });
  } catch (error) {
    if (error instanceof AppError && error.code === 'unauthenticated') {
      c.header('Set-Cookie', clearedPendingCookie());
    }
    throw error;
  }
}

/** Installs the session a completed factor opened, and clears the step. */
function signIn(c: RouteContext, session: { token: string; maxAgeSeconds: number }): void {
  c.header('Set-Cookie', sessionCookie(session.token, session.maxAgeSeconds), { append: true });
  c.header('Set-Cookie', clearedPendingCookie(), { append: true });
}

function progressBody(c: RouteContext, result: EnrolProgress) {
  if (result.kind === 'enrolling') {
    return { stage: 'enroll' as const, remaining: [...result.remaining] };
  }
  signIn(c, result.session);
  return {
    stage: 'complete' as const,
    user: result.session.user,
    recoveryCodes: [...result.recoveryCodes],
  };
}

export function registerMfaRoutes(app: ApiApp, context: MfaContext): void {
  app.openapi(totpRoute, async (c) => {
    const { code } = c.req.valid('json');
    const session = await inStep(c, (request) => verifyTotpLogin(context, request, code));
    signIn(c, session);
    return c.json(session.user, 200);
  });

  app.openapi(passkeyOptionsRoute, async (c) =>
    c.json(await inStep(c, (request) => passkeyRequestOptions(context, request)), 200),
  );

  app.openapi(passkeyRoute, async (c) => {
    const { credential } = c.req.valid('json');
    const session = await inStep(c, (request) => verifyPasskeyLogin(context, request, credential));
    signIn(c, session);
    return c.json(session.user, 200);
  });

  app.openapi(codeRoute, async (c) => {
    const { code } = c.req.valid('json');
    const step = await inStep(c, (request) => useCode(context, request, code));
    c.header('Set-Cookie', pendingCookie(step.token, step.maxAgeSeconds));
    return c.json(
      { stage: 'enroll' as const, factors: ['totp' as const, 'passkey' as const] },
      202,
    );
  });

  app.openapi(enrolTotpRoute, async (c) =>
    c.json(await inStep(c, (request) => startTotpEnrolment(context, request)), 200),
  );

  app.openapi(enrolTotpConfirmRoute, async (c) => {
    const { code } = c.req.valid('json');
    const result = await inStep(c, (request) => confirmTotpEnrolment(context, request, code));
    return c.json(progressBody(c, result), 200);
  });

  app.openapi(enrolPasskeyOptionsRoute, async (c) =>
    c.json(await inStep(c, (request) => passkeyCreationOptions(context, request)), 200),
  );

  app.openapi(enrolPasskeyRoute, async (c) => {
    const { credential } = c.req.valid('json');
    const result = await inStep(c, (request) => registerPasskey(context, request, credential));
    return c.json(progressBody(c, result), 200);
  });

  app.openapi(peerResetRoute, async (c) => {
    const { personId } = c.req.valid('json');
    c.header('Cache-Control', 'no-store');
    return c.json(await peerReset(context, c.var.scope, requirePrincipal(c), personId), 200);
  });
}

/** The mfa module: the second-factor routes and the peer reset (T0.5b). */
export const mfaModule: ApiModule = {
  name: 'mfa',
  register: (app, deps) => registerMfaRoutes(app, createMfaContext(deps)),
};
