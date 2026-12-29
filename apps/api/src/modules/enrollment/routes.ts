// The enrollment routes: creating a student (T1.3a), linking and unlinking a parent (T1.3b). Admins only.

import { requirePrincipal } from '../../platform/http/auth.ts';
import { defineRoute } from '../../platform/http/define-route.ts';
import { ownershipPolicy } from '../../platform/http/ownership.ts';
import type { ApiApp, ApiModule, AppDeps } from '../../platform/http/types.ts';
import { REAUTH_WINDOW_MS } from '../accounts/index.ts';
import { setGuardian } from './guardians.ts';
import { CreateStudentRequestSchema, GuardianParamsSchema, StudentSchema } from './model.ts';
import { createStudent } from './service.ts';

export const createStudentRoute = defineRoute({
  method: 'post',
  path: '/api/admin/students',
  access: {
    roles: ['admin'],
    ownership: { none: 'creates a new person; an ID that was ever used is refused' },
  },
  summary: 'Create a student without an account, linked to up to four existing parents',
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: CreateStudentRequestSchema } },
    },
  },
  responses: {
    201: { description: 'Created', content: { 'application/json': { schema: StudentSchema } } },
  },
});

/** A link shows the child's whole record to someone, and so asks for the password again (D-119). */
const guardianAccess = {
  roles: ['admin'],
  ownership: ownershipPolicy('students.active'),
  reauthWithinMs: REAUTH_WINDOW_MS,
} as const;

export const linkGuardianRoute = defineRoute({
  method: 'put',
  path: '/api/admin/students/{studentId}/guardians/{guardianId}',
  access: guardianAccess,
  summary: 'Link a parent to a student',
  request: { params: GuardianParamsSchema },
  responses: { 204: { description: 'Linked, now or already' } },
});

export const unlinkGuardianRoute = defineRoute({
  method: 'delete',
  path: '/api/admin/students/{studentId}/guardians/{guardianId}',
  access: guardianAccess,
  summary: 'Unlink a parent from a student, which ends their access at once',
  request: { params: GuardianParamsSchema },
  responses: { 204: { description: 'Not linked, now or already' } },
});

export const enrollmentModule: ApiModule = {
  name: 'enrollment',
  register(app: ApiApp, deps: AppDeps) {
    app.openapi(createStudentRoute, async (c) => {
      c.header('Cache-Control', 'no-store');
      const student = await createStudent(
        deps,
        c.var.scope,
        requirePrincipal(c),
        c.req.valid('json'),
      );
      return c.json(student, 201);
    });
    app.openapi(linkGuardianRoute, async (c) => {
      await setGuardian(deps, c.var.scope, requirePrincipal(c), c.req.valid('param'), true);
      return c.body(null, 204);
    });
    app.openapi(unlinkGuardianRoute, async (c) => {
      await setGuardian(deps, c.var.scope, requirePrincipal(c), c.req.valid('param'), false);
      return c.body(null, 204);
    });
  },
};
