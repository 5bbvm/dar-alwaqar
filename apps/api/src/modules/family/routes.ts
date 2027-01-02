// The parents' routes (T3.3, D-141). Only while acting as a parent: a teacher who is also a parent does not read their
// own child's record as a teacher.
import { requirePrincipal } from '../../platform/http/auth.ts';
import { defineRoute } from '../../platform/http/define-route.ts';
import { ownershipPolicy } from '../../platform/http/ownership.ts';
import type { ApiModule } from '../../platform/http/types.ts';
import {
  ChildParamsSchema,
  ChildRecordSchema,
  ChildrenSchema,
  parseCursor,
  RecordQuerySchema,
} from './model.ts';
import { readChildren } from './service/children.ts';
import { readRecord } from './service/record.ts';

export const childrenRoute = defineRoute({
  method: 'get',
  path: '/api/parent/children',
  access: {
    roles: ['parent'],
    ownership: { none: "only the caller's own children, found by the caller's ID" },
  },
  summary: "The caller's children, and how to reach the center",
  responses: {
    200: {
      description: 'Every child linked to the caller now',
      content: { 'application/json': { schema: ChildrenSchema } },
    },
  },
});

export const recordRoute = defineRoute({
  method: 'get',
  path: '/api/parent/children/{studentId}/history',
  access: { roles: ['parent'], ownership: ownershipPolicy('students.linked') },
  summary: "A child's sessions, the newest first",
  request: { params: ChildParamsSchema, query: RecordQuerySchema },
  responses: {
    200: {
      description: 'One page of the record',
      content: { 'application/json': { schema: ChildRecordSchema } },
    },
  },
});

export const familyModule: ApiModule = {
  name: 'family',
  register(app, deps) {
    app.openapi(childrenRoute, async (c) => {
      c.header('Cache-Control', 'no-store');
      return c.json(await readChildren(deps, c.var.scope, requirePrincipal(c).personId), 200);
    });
    app.openapi(recordRoute, async (c) => {
      c.header('Cache-Control', 'no-store');
      const { studentId } = c.req.valid('param');
      const before = parseCursor(c.req.valid('query').before);
      const { personId } = requirePrincipal(c);
      return c.json(await readRecord(deps, c.var.scope, personId, studentId, before), 200);
    });
  },
};
