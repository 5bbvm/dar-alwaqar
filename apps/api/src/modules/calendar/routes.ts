// The calendar's routes (T2.1): admins only, but for the one through which a teacher cancels their own session
// (T2.2).
import { requirePrincipal } from '../../platform/http/auth.ts';
import { defineRoute } from '../../platform/http/define-route.ts';
import { ownershipPolicy } from '../../platform/http/ownership.ts';
import type { ApiApp, ApiModule, AppDeps } from '../../platform/http/types.ts';
import {
  AddSessionRequestSchema,
  ClosureParamsSchema,
  ClosureResultSchema,
  ClosuresSchema,
  CreateClosureRequestSchema,
  PlannedSessionsSchema,
  SectionParamsSchema,
  SessionKeySchema,
} from './model.ts';
import {
  addSession,
  cancelOwnSession,
  cancelSession,
  listPlanned,
  restoreSession,
} from './service/class-sessions.ts';
import { addClosure, listClosures, removeClosure } from './service/closures.ts';

const onSection = { roles: ['admin'], ownership: ownershipPolicy('sections.known') } as const;

export const listClosuresRoute = defineRoute({
  method: 'get',
  path: '/api/admin/closures',
  access: { roles: ['admin'], ownership: { none: "the center's own days, no person's data" } },
  summary: 'The days without classes, the latest first',
  responses: {
    200: {
      description: 'The closures',
      content: { 'application/json': { schema: ClosuresSchema } },
    },
  },
});

export const createClosureRoute = defineRoute({
  method: 'post',
  path: '/api/admin/closures',
  access: {
    roles: ['admin'],
    ownership: { none: 'creates a new closure; an ID in use is refused' },
  },
  summary: 'Add days without classes',
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: CreateClosureRequestSchema } },
    },
  },
  responses: {
    200: {
      description: 'Saved, or the first day that has attendance',
      content: { 'application/json': { schema: ClosureResultSchema } },
    },
  },
});

export const removeClosureRoute = defineRoute({
  method: 'delete',
  path: '/api/admin/closures/{closureId}',
  access: { roles: ['admin'], ownership: ownershipPolicy('closures.known') },
  summary: 'Remove a closure, which brings its sessions back',
  request: { params: ClosureParamsSchema },
  responses: { 204: { description: 'Removed' } },
});

export const plannedSessionsRoute = defineRoute({
  method: 'get',
  path: '/api/admin/sections/{sectionId}/class-sessions',
  access: onSection,
  summary: "A section's extra and cancelled sessions from today on",
  request: { params: SectionParamsSchema },
  responses: {
    200: {
      description: 'The sessions',
      content: { 'application/json': { schema: PlannedSessionsSchema } },
    },
  },
});

export const addSessionRoute = defineRoute({
  method: 'post',
  path: '/api/admin/class-sessions',
  access: onSection,
  summary: 'Add an extra session to a section',
  request: {
    body: { required: true, content: { 'application/json': { schema: AddSessionRequestSchema } } },
  },
  responses: { 204: { description: 'Added' } },
});

const key = {
  body: { required: true, content: { 'application/json': { schema: SessionKeySchema } } },
} as const;

export const cancelSessionRoute = defineRoute({
  method: 'post',
  path: '/api/admin/class-sessions/cancel',
  access: onSection,
  summary: 'Cancel a session that has no attendance',
  request: key,
  responses: { 204: { description: 'Cancelled, now or already' } },
});

export const cancelOwnSessionRoute = defineRoute({
  method: 'post',
  path: '/api/teacher/class-sessions/cancel',
  access: { roles: ['teacher'], ownership: ownershipPolicy('sections.taught') },
  summary: 'Say that a session of an own section was not held',
  request: key,
  responses: { 204: { description: 'Cancelled, now or already' } },
});

export const restoreSessionRoute = defineRoute({
  method: 'post',
  path: '/api/admin/class-sessions/restore',
  access: onSection,
  summary: 'Undo the cancellation of a session',
  request: key,
  responses: { 204: { description: 'Not cancelled, now or already' } },
});

export const calendarModule: ApiModule = {
  name: 'calendar',
  register(app: ApiApp, deps: AppDeps) {
    app.openapi(listClosuresRoute, async (c) => {
      c.header('Cache-Control', 'no-store');
      return c.json({ closures: await listClosures(deps) }, 200);
    });
    app.openapi(createClosureRoute, async (c) => {
      c.header('Cache-Control', 'no-store');
      const caller = requirePrincipal(c);
      return c.json(await addClosure(deps, c.var.scope, caller, c.req.valid('json')), 200);
    });
    app.openapi(removeClosureRoute, async (c) => {
      const { closureId } = c.req.valid('param');
      await removeClosure(deps, c.var.scope, requirePrincipal(c), closureId);
      return c.body(null, 204);
    });
    app.openapi(plannedSessionsRoute, async (c) => {
      c.header('Cache-Control', 'no-store');
      return c.json({ sessions: await listPlanned(deps, c.req.valid('param').sectionId) }, 200);
    });
    app.openapi(addSessionRoute, async (c) => {
      await addSession(deps, c.var.scope, requirePrincipal(c), c.req.valid('json'));
      return c.body(null, 204);
    });
    app.openapi(cancelSessionRoute, async (c) => {
      await cancelSession(deps, c.var.scope, requirePrincipal(c), c.req.valid('json'));
      return c.body(null, 204);
    });
    app.openapi(cancelOwnSessionRoute, async (c) => {
      await cancelOwnSession(deps, c.var.scope, requirePrincipal(c), c.req.valid('json'));
      return c.body(null, 204);
    });
    app.openapi(restoreSessionRoute, async (c) => {
      await restoreSession(deps, c.var.scope, requirePrincipal(c), c.req.valid('json'));
      return c.body(null, 204);
    });
  },
};
