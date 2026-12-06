// Test-only routes, mounted through createApp's `extraModules` and never by the Worker entry. They
// drive the error paths the real modules cannot yet reach: body validation, size limits, crashes.
import { ROLES } from '@dar-alwaqar/shared';
import { z } from '@hono/zod-openapi';
import { HTTPException } from 'hono/http-exception';
import { getPersonSummary } from '../modules/people/index.ts';
import { requirePrincipal } from '../platform/http/auth.ts';
import { defineRoute } from '../platform/http/define-route.ts';
import { ownershipPolicy, requireOwned } from '../platform/http/ownership.ts';
import { requirePending } from '../platform/http/pending.ts';
import { AppError } from '../platform/http/problem.ts';
import type { ApiModule } from '../platform/http/types.ts';

/** A marker that must never appear in a response or a log line. */
export const SECRET_MARKER = 'MARKER-7f3a9c-do-not-leak';

const EchoSchema = z.object({ name: z.string().max(20) });

const echoRoute = defineRoute({
  method: 'post',
  path: '/api/test/echo',
  access: 'public',
  request: {
    body: { required: true, content: { 'application/json': { schema: EchoSchema } } },
  },
  responses: {
    200: { description: 'Echo', content: { 'application/json': { schema: EchoSchema } } },
  },
});

const failureRoute = defineRoute({
  method: 'get',
  path: '/api/test/fail/{kind}',
  access: 'public',
  request: { params: z.object({ kind: z.enum(['crash', 'app-error', 'http-401', 'string']) }) },
  responses: { 200: { description: 'Never returned' } },
});

// Authenticated routes, for the access guard and the re-authentication guard (D-080). Only the
// accounts tests mount them, because they need a database to resolve a session.
const guardedRoute = defineRoute({
  method: 'get',
  path: '/api/test/guarded',
  access: { roles: ROLES, ownership: { none: 'test route: returns only the caller' } },
  responses: {
    200: {
      description: 'The caller',
      content: { 'application/json': { schema: z.object({ personId: z.string() }) } },
    },
  },
});

const duringChangeRoute = defineRoute({
  method: 'get',
  path: '/api/test/during-change',
  access: {
    roles: ROLES,
    ownership: { none: 'test route: returns only the caller' },
    duringPasswordChange: true,
  },
  responses: {
    200: {
      description: 'The caller',
      content: { 'application/json': { schema: z.object({ personId: z.string() }) } },
    },
  },
});

const sensitiveRoute = defineRoute({
  method: 'post',
  path: '/api/test/sensitive',
  access: {
    roles: ROLES,
    ownership: { none: 'test route: echoes the request' },
    reauthWithinMs: 5 * 60_000,
  },
  request: { body: { required: true, content: { 'application/json': { schema: EchoSchema } } } },
  responses: {
    200: { description: 'Echo', content: { 'application/json': { schema: EchoSchema } } },
  },
});

// The reference endpoint of the access matrix (T0.6): a resource named in the path, owned by the
// person it names. Teachers and students may read their own; anyone else's is a 404, identical to a
// resource that does not exist. It is test-only: never in MODULES, so it is not in the contract.
const recordRoute = defineRoute({
  method: 'get',
  path: '/api/test/records/{ownerId}',
  access: {
    roles: ['teacher', 'student'],
    ownership: ownershipPolicy('test-records.self'),
  },
  request: { params: z.object({ ownerId: z.string().regex(/^[0-9a-f]{32}$/) }) },
  responses: {
    200: {
      description: 'The record',
      content: {
        'application/json': { schema: z.object({ ownerId: z.string(), status: z.string() }) },
      },
    },
  },
});

// A second-factor route (T0.5b): only a live `verify` step reaches it. It drives the pending guard and
// the matrix's pending mode until the real verify routes exist (phase 3).
const pendingVerifyRoute = defineRoute({
  method: 'post',
  path: '/api/test/pending/verify',
  access: { pending: 'verify' },
  responses: {
    200: {
      description: 'The step',
      content: {
        'application/json': {
          schema: z.object({ personId: z.string(), purpose: z.string() }),
        },
      },
    },
  },
});

export const testModule: ApiModule = {
  name: 'test',
  register(app, deps) {
    app.openapi(recordRoute, async (c) => {
      const { ownerId } = c.req.valid('param');
      // The same read for an own, a foreign and a missing record; the policy is the predicate.
      const person = await getPersonSummary(deps, ownerId);
      requireOwned(person !== null && ownerId === requirePrincipal(c).personId);
      return c.json({ ownerId, status: person?.status ?? 'unknown' }, 200);
    });
    app.openapi(echoRoute, (c) => c.json(c.req.valid('json'), 200));
    app.openapi(guardedRoute, (c) => c.json({ personId: requirePrincipal(c).personId }, 200));
    app.openapi(duringChangeRoute, (c) => c.json({ personId: requirePrincipal(c).personId }, 200));
    app.openapi(sensitiveRoute, (c) => c.json(c.req.valid('json'), 200));
    app.openapi(pendingVerifyRoute, (c) => {
      const { personId, purpose } = requirePending(c);
      return c.json({ personId, purpose }, 200);
    });
    app.openapi(failureRoute, (c) => {
      const { kind } = c.req.valid('param');
      if (kind === 'app-error') throw new AppError(404, 'not_found');
      if (kind === 'http-401') throw new HTTPException(401, { message: SECRET_MARKER });
      if (kind === 'string') throw SECRET_MARKER;
      throw new TypeError(`failure while handling ${SECRET_MARKER}`);
    });
  },
};
