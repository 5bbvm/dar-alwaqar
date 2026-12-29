// The enrollment routes (T1.3a): creating a student. Admins only.

import { requirePrincipal } from '../../platform/http/auth.ts';
import { defineRoute } from '../../platform/http/define-route.ts';
import type { ApiApp, ApiModule, AppDeps } from '../../platform/http/types.ts';
import { CreateStudentRequestSchema, StudentSchema } from './model.ts';
import { createStudent } from './service.ts';

export const createStudentRoute = defineRoute({
  method: 'post',
  path: '/api/admin/students',
  access: {
    roles: ['admin'],
    ownership: { none: 'creates a new person; an ID that was ever used is refused' },
  },
  summary: 'Create a student, without an account',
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
  },
};
