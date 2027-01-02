// The evaluation's routes (T2.4): one student in one session, for the section's teacher or an admin, and the next
// assignment, for a teacher the student has now. Both answer not found for everyone else.
import { requirePrincipal } from '../../platform/http/auth.ts';
import { defineRoute } from '../../platform/http/define-route.ts';
import { ownershipPolicy } from '../../platform/http/ownership.ts';
import type { ApiApp, ApiModule, AppDeps } from '../../platform/http/types.ts';
import {
  AssignmentSchema,
  ReplaceAssignmentRequestSchema,
  SaveEvaluationRequestSchema,
  StudentEvaluationSchema,
  StudentInSessionParamsSchema,
  StudentParamsSchema,
} from './model.ts';
import { replaceAssignment } from './service/assign.ts';
import { saveEvaluation, studentEvaluation } from './service/evaluate.ts';

const responses = {
  200: {
    description: 'The student and their evaluation',
    content: { 'application/json': { schema: StudentEvaluationSchema } },
  },
} as const;

/** The two routes on one student in one session, for one role. */
const onStudent = <
  const Role extends 'teacher' | 'admin',
  const Policy extends 'sections.taught' | 'sections.known',
>(
  role: Role,
  policy: Policy,
) => {
  const access = { roles: [role], ownership: ownershipPolicy(policy) } as const;
  const path =
    `/api/${role}/class-sessions/{sectionId}/{heldOn}/{startsMinute}/evaluations/{studentId}` as const;
  return {
    read: defineRoute({
      method: 'get',
      path,
      access,
      summary: "One student's evaluation in a session",
      request: { params: StudentInSessionParamsSchema },
      responses,
    }),
    save: defineRoute({
      method: 'put',
      path,
      access,
      summary: "Save one student's evaluation in a session",
      request: {
        params: StudentInSessionParamsSchema,
        body: {
          required: true,
          content: { 'application/json': { schema: SaveEvaluationRequestSchema } },
        },
      },
      responses,
    }),
  };
};
export const teacherEvaluationRoutes = onStudent('teacher', 'sections.taught');
export const adminEvaluationRoutes = onStudent('admin', 'sections.known');

export const replaceAssignmentRoute = defineRoute({
  method: 'put',
  path: '/api/teacher/students/{studentId}/assignment',
  access: { roles: ['teacher'], ownership: ownershipPolicy('students.taught') },
  summary: "Replace a student's next assignment",
  request: {
    params: StudentParamsSchema,
    body: {
      required: true,
      content: { 'application/json': { schema: ReplaceAssignmentRequestSchema } },
    },
  },
  responses: {
    200: {
      description: 'The current assignment',
      content: { 'application/json': { schema: AssignmentSchema } },
    },
  },
});

export const evaluationModule: ApiModule = {
  name: 'evaluation',
  register(app: ApiApp, deps: AppDeps) {
    for (const [routes, role] of [
      [teacherEvaluationRoutes, 'teacher'],
      [adminEvaluationRoutes, 'admin'],
    ] as const) {
      app.openapi(routes.read, async (c) => {
        c.header('Cache-Control', 'no-store');
        const [caller, { studentId, ...key }] = [requirePrincipal(c), c.req.valid('param')];
        const { scope } = c.var;
        return c.json(await studentEvaluation(deps, scope, role, caller, key, studentId), 200);
      });
      app.openapi(routes.save, async (c) => {
        c.header('Cache-Control', 'no-store');
        const [caller, { studentId, ...key }] = [requirePrincipal(c), c.req.valid('param')];
        const { scope } = c.var;
        const request = c.req.valid('json');
        await saveEvaluation(deps, scope, role, caller, key, studentId, request);
        return c.json(await studentEvaluation(deps, scope, role, caller, key, studentId), 200);
      });
    }
    app.openapi(replaceAssignmentRoute, async (c) => {
      c.header('Cache-Control', 'no-store');
      const [caller, { studentId }] = [requirePrincipal(c), c.req.valid('param')];
      const request = c.req.valid('json');
      return c.json(await replaceAssignment(deps, c.var.scope, caller, studentId, request), 200);
    });
  },
};
