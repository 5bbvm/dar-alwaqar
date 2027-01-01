// The enrollment routes: creating a student (T1.3a), linking and unlinking a parent (T1.3b), and the
// student's section (T1.4). Admins only.

import { requirePrincipal } from '../../platform/http/auth.ts';
import { defineRoute } from '../../platform/http/define-route.ts';
import { ownershipPolicy } from '../../platform/http/ownership.ts';
import type { ApiApp, ApiModule, AppDeps } from '../../platform/http/types.ts';
import {
  CreateStudentRequestSchema,
  EndEnrollmentRequestSchema,
  EnrollmentParamsSchema,
  EnrollmentRequestSchema,
  GuardianParamsSchema,
  StudentParamsSchema,
  StudentSchema,
} from './model.ts';
import { createStudent } from './service/create.ts';
import { type AttendanceUse, endEnrollment, enroll, transfer } from './service/enrollments.ts';
import { setGuardian } from './service/guardians.ts';

export const createStudentRoute = defineRoute({
  method: 'post',
  path: '/api/admin/students',
  access: {
    roles: ['admin'],
    ownership: { none: 'creates a new person; an ID that was ever used is refused' },
  },
  summary:
    'Create a student without an account, linked to up to four existing parents, in a section or none',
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

/** The re-authentication a link needs (D-040, five minutes): the same window as an account's changes. */
const LINK_REAUTH_MS = 5 * 60_000;

/** A link shows the child's whole record to someone, and so asks for the password again (D-119). */
const guardianAccess = {
  roles: ['admin'],
  ownership: ownershipPolicy('students.active'),
  reauthWithinMs: LINK_REAUTH_MS,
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

const enrollmentAccess = {
  roles: ['admin'],
  ownership: ownershipPolicy('students.active'),
} as const;
const enrollmentBody = {
  required: true,
  content: { 'application/json': { schema: EnrollmentRequestSchema } },
} as const;

export const enrollRoute = defineRoute({
  method: 'post',
  path: '/api/admin/students/{studentId}/enrollments',
  access: enrollmentAccess,
  summary: 'Put a student who is in no section in one, from today or up to 30 days back',
  request: { params: StudentParamsSchema, body: enrollmentBody },
  responses: { 204: { description: 'Enrolled' } },
});

export const transferRoute = defineRoute({
  method: 'post',
  path: '/api/admin/students/{studentId}/enrollments/{enrollmentId}/transfer',
  access: enrollmentAccess,
  summary: 'End an open enrolment and start one in another section on the same day',
  request: { params: EnrollmentParamsSchema, body: enrollmentBody },
  responses: { 204: { description: 'Transferred' } },
});

export const endEnrollmentRoute = defineRoute({
  method: 'post',
  path: '/api/admin/students/{studentId}/enrollments/{enrollmentId}/end',
  access: enrollmentAccess,
  summary: 'End an open enrolment; its history stays',
  request: {
    params: EnrollmentParamsSchema,
    body: {
      required: true,
      content: { 'application/json': { schema: EndEnrollmentRequestSchema } },
    },
  },
  responses: { 204: { description: 'Ended' } },
});

/** `attendance` answers for the module above this one (T2.2). */
export const createEnrollmentModule = ({
  attendance,
}: {
  readonly attendance: AttendanceUse;
}): ApiModule => ({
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
    app.openapi(enrollRoute, async (c) => {
      const { studentId } = c.req.valid('param');
      await enroll(deps, c.var.scope, requirePrincipal(c), studentId, c.req.valid('json'));
      return c.body(null, 204);
    });
    app.openapi(transferRoute, async (c) => {
      const target = c.req.valid('param');
      await transfer(
        deps,
        attendance,
        c.var.scope,
        requirePrincipal(c),
        target,
        c.req.valid('json'),
      );
      return c.body(null, 204);
    });
    app.openapi(endEnrollmentRoute, async (c) => {
      const { endsOn } = c.req.valid('json');
      await endEnrollment(
        deps,
        attendance,
        c.var.scope,
        requirePrincipal(c),
        c.req.valid('param'),
        endsOn,
      );
      return c.body(null, 204);
    });
  },
});
