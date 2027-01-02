// Sessions and their attendance (T2.2, T2.3). A teacher is always the caller, and the section in the address must
// be one they are assigned to now; anything else is not found. An admin uses the same three addresses for every
// section, and reads what is missing.
import { afterResponse } from '../../platform/http/after-response.ts';
import { requirePrincipal } from '../../platform/http/auth.ts';
import { defineRoute } from '../../platform/http/define-route.ts';
import { ownershipPolicy } from '../../platform/http/ownership.ts';
import type { ApiApp, ApiModule, AppDeps } from '../../platform/http/types.ts';
import {
  CorrectAttendanceRequestSchema,
  MissingAttendanceQuerySchema,
  MissingAttendanceSchema,
  PastSessionsQuerySchema,
  PastSessionsSchema,
  SectionParamsSchema,
  SessionAttendanceSchema,
  SessionParamsSchema,
  StudentInSessionParamsSchema,
  SubmitAttendanceRequestSchema,
  TeacherSessionsSchema,
} from './model.ts';
import { asAdmin, asTeacher } from './service/actor.ts';
import { correctAttendance } from './service/correct.ts';
import type { EvaluationUse } from './service/evaluation-port.ts';
import { missingAttendance, pastSessions } from './service/past.ts';
import { sessionAttendance, teacherSessions } from './service/read.ts';
import { sendPushes } from './service/send.ts';
import { submitAttendance } from './service/submit.ts';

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
  summary: "Today's sessions, and the earlier ones the teacher can still act on",
  responses: {
    200: {
      description: 'The sessions',
      content: { 'application/json': { schema: TeacherSessionsSchema } },
    },
  },
});

/** The three routes on one session, for one role. */
const onSession = <
  const Role extends 'teacher' | 'admin',
  const Policy extends 'sections.taught' | 'sections.known',
>(
  role: Role,
  policy: Policy,
) => {
  const access = { roles: [role], ownership: ownershipPolicy(policy) } as const;
  const path = `/api/${role}/class-sessions/{sectionId}/{heldOn}/{startsMinute}` as const;
  return {
    read: defineRoute({
      method: 'get',
      path,
      access,
      summary: 'One session, with its students and what was submitted',
      request: { params: SessionParamsSchema },
      responses: attendance,
    }),
    submit: defineRoute({
      method: 'put',
      path: `${path}/attendance`,
      access,
      summary: 'Submit the attendance: the exceptions, and everyone else as present',
      request: {
        params: SessionParamsSchema,
        body: {
          required: true,
          content: { 'application/json': { schema: SubmitAttendanceRequestSchema } },
        },
      },
      responses: attendance,
    }),
    correct: defineRoute({
      method: 'patch',
      path: `${path}/attendance/{studentId}`,
      access,
      summary: "Correct one student's status",
      request: {
        params: StudentInSessionParamsSchema,
        body: {
          required: true,
          content: { 'application/json': { schema: CorrectAttendanceRequestSchema } },
        },
      },
      responses: attendance,
    }),
  };
};
export const teacherSessionRoutes = onSession('teacher', 'sections.taught');
export const adminSessionRoutes = onSession('admin', 'sections.known');

export const missingAttendanceRoute = defineRoute({
  method: 'get',
  path: '/api/admin/missing-attendance',
  access: { roles: ['admin'], ownership: { none: 'every section, without any name of a person' } },
  summary: 'The sessions whose attendance is missing, or misses a student',
  request: { query: MissingAttendanceQuerySchema },
  responses: {
    200: {
      description: 'The sessions',
      content: { 'application/json': { schema: MissingAttendanceSchema } },
    },
  },
});

export const pastSessionsRoute = defineRoute({
  method: 'get',
  path: '/api/admin/sections/{sectionId}/past-class-sessions',
  access: { roles: ['admin'], ownership: ownershipPolicy('sections.known') },
  summary: "A section's previous sessions, the latest first",
  request: { params: SectionParamsSchema, query: PastSessionsQuerySchema },
  responses: {
    200: {
      description: 'The sessions',
      content: { 'application/json': { schema: PastSessionsSchema } },
    },
  },
});

/** `evaluation` answers for the module above this one (T2.4). */
export const createAttendanceModule = ({
  evaluation,
}: {
  readonly evaluation: EvaluationUse;
}): ApiModule => ({
  name: 'attendance',
  register(app: ApiApp, deps: AppDeps) {
    app.openapi(teacherSessionsRoute, async (c) => {
      c.header('Cache-Control', 'no-store');
      return c.json(await teacherSessions(deps, requirePrincipal(c)), 200);
    });
    for (const [routes, actorIn] of [
      [teacherSessionRoutes, asTeacher],
      [adminSessionRoutes, asAdmin],
    ] as const) {
      app.openapi(routes.read, async (c) => {
        c.header('Cache-Control', 'no-store');
        const [caller, key] = [requirePrincipal(c), c.req.valid('param')];
        return c.json(await sessionAttendance(deps, evaluation, actorIn, caller, key), 200);
      });
      app.openapi(routes.submit, async (c) => {
        c.header('Cache-Control', 'no-store');
        const [caller, key] = [requirePrincipal(c), c.req.valid('param')];
        await submitAttendance(deps, c.var.scope, actorIn, caller, key, c.req.valid('json'));
        const saved = await sessionAttendance(deps, evaluation, actorIn, caller, key);
        afterResponse(c, 'push.deliver', () => sendPushes(deps, c.var.scope));
        return c.json(saved, 200);
      });
      app.openapi(routes.correct, async (c) => {
        c.header('Cache-Control', 'no-store');
        const [caller, { studentId, ...key }] = [requirePrincipal(c), c.req.valid('param')];
        const request = c.req.valid('json');
        await correctAttendance(
          deps,
          evaluation,
          c.var.scope,
          actorIn,
          caller,
          key,
          studentId,
          request,
        );
        const saved = await sessionAttendance(deps, evaluation, actorIn, caller, key);
        afterResponse(c, 'push.deliver', () => sendPushes(deps, c.var.scope));
        return c.json(saved, 200);
      });
    }
    app.openapi(missingAttendanceRoute, async (c) => {
      c.header('Cache-Control', 'no-store');
      return c.json(await missingAttendance(deps, c.req.valid('query').range), 200);
    });
    app.openapi(pastSessionsRoute, async (c) => {
      c.header('Cache-Control', 'no-store');
      const { sectionId } = c.req.valid('param');
      return c.json(await pastSessions(deps, sectionId, c.req.valid('query').before), 200);
    });
  },
});
