// Test-only routes, mounted through createApp's `extraModules` and never by the Worker entry. They
// drive the error paths the real modules cannot yet reach: body validation, size limits, crashes.
import { z } from '@hono/zod-openapi';
import { HTTPException } from 'hono/http-exception';
import { requirePrincipal } from '../platform/http/auth.ts';
import { defineRoute } from '../platform/http/define-route.ts';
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
  access: 'authenticated',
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
  access: 'authenticated',
  duringPasswordChange: true,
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
  access: 'authenticated',
  reauthWithinMs: 5 * 60_000,
  request: { body: { required: true, content: { 'application/json': { schema: EchoSchema } } } },
  responses: {
    200: { description: 'Echo', content: { 'application/json': { schema: EchoSchema } } },
  },
});

export const testModule: ApiModule = {
  name: 'test',
  register(app) {
    app.openapi(echoRoute, (c) => c.json(c.req.valid('json'), 200));
    app.openapi(guardedRoute, (c) => c.json({ personId: requirePrincipal(c).personId }, 200));
    app.openapi(duringChangeRoute, (c) => c.json({ personId: requirePrincipal(c).personId }, 200));
    app.openapi(sensitiveRoute, (c) => c.json(c.req.valid('json'), 200));
    app.openapi(failureRoute, (c) => {
      const { kind } = c.req.valid('param');
      if (kind === 'app-error') throw new AppError(404, 'not_found');
      if (kind === 'http-401') throw new HTTPException(401, { message: SECRET_MARKER });
      if (kind === 'string') throw SECRET_MARKER;
      throw new TypeError(`failure while handling ${SECRET_MARKER}`);
    });
  },
};
