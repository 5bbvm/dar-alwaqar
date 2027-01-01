// The teacher's sessions and their attendance (T2.2). The teacher is always the caller, and the section in the
// address must be one they are assigned to now; anything else is not found.
import { requirePrincipal } from '../../platform/http/auth.ts';
import { defineRoute } from '../../platform/http/define-route.ts';
import { ownershipPolicy } from '../../platform/http/ownership.ts';
import type { ApiApp, ApiModule, AppDeps } from '../../platform/http/types.ts';
import {
  SessionAttendanceSchema,
  SessionParamsSchema,
  SubmitAttendanceRequestSchema,
  TeacherSessionsSchema,
} from './model.ts';
import { sessionAttendance, teacherSessions } from './service/read.ts';
import { submitAttendance } from './service/submit.ts';

const onSession = { roles: ['teacher'], ownership: ownershipPolicy('sections.taught') } as const;
const attendance = {
  200: {
    description: 'The session and its students',
    content: { 'application/json': { schema: SessionAttendanceSchema } },
  },
} as const;

export const teacherSessionsRoute = defineRoute({
  method: 'get',
  path: '/api/teacher/class-sessions',
  access: {
    roles: ['teacher'],
    ownership: { none: "only the caller's own sections, found by the caller's ID" },
  },
  summary: "Today's sessions, and the earlier ones that wait for their attendance",
  responses: {
    200: {
      description: 'The sessions',
      content: { 'application/json': { schema: TeacherSessionsSchema } },
    },
  },
});

export const sessionAttendanceRoute = defineRoute({
  method: 'get',
  path: '/api/teacher/class-sessions/{sectionId}/{heldOn}/{startsMinute}',
  access: onSession,
  summary: 'One session, with its students and what was submitted',
  request: { params: SessionParamsSchema },
  responses: attendance,
});

export const submitAttendanceRoute = defineRoute({
  method: 'put',
  path: '/api/teacher/class-sessions/{sectionId}/{heldOn}/{startsMinute}/attendance',
  access: onSession,
  summary: 'Submit the attendance: the exceptions, and everyone else as present',
  request: {
    params: SessionParamsSchema,
    body: {
      required: true,
      content: { 'application/json': { schema: SubmitAttendanceRequestSchema } },
    },
  },
  responses: attendance,
});

export const attendanceModule: ApiModule = {
  name: 'attendance',
  register(app: ApiApp, deps: AppDeps) {
    app.openapi(teacherSessionsRoute, async (c) => {
      c.header('Cache-Control', 'no-store');
      return c.json(await teacherSessions(deps, requirePrincipal(c)), 200);
    });
    app.openapi(sessionAttendanceRoute, async (c) => {
      c.header('Cache-Control', 'no-store');
      return c.json(await sessionAttendance(deps, requirePrincipal(c), c.req.valid('param')), 200);
    });
    app.openapi(submitAttendanceRoute, async (c) => {
      c.header('Cache-Control', 'no-store');
      const [caller, key] = [requirePrincipal(c), c.req.valid('param')];
      await submitAttendance(deps, c.var.scope, caller, key, c.req.valid('json'));
      return c.json(await sessionAttendance(deps, caller, key), 200);
    });
  },
};
