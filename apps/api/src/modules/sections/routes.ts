// The sections' routes (T1.2): admins only. The list and the section page are the directory's.
import { requirePrincipal } from '../../platform/http/auth.ts';
import { defineRoute } from '../../platform/http/define-route.ts';
import { ownershipPolicy } from '../../platform/http/ownership.ts';
import type { ApiApp, ApiModule, AppDeps } from '../../platform/http/types.ts';
import {
  ArchiveSectionRequestSchema,
  AssignTeacherRequestSchema,
  ClashResultSchema,
  CreateSectionRequestSchema,
  ScheduleRequestSchema,
  ScheduleResultSchema,
  SectionParamsSchema,
  SectionTeacherParamsSchema,
  UpdateSectionRequestSchema,
} from './model.ts';
import type { ScheduleEffect, SectionUse } from './service/change.ts';
import { setSchedule } from './service/schedule.ts';
import { archiveSection, createSection, updateSection } from './service/sections.ts';
import { assignTeacher, removeTeacher } from './service/teachers.ts';

const access = { roles: ['admin'], ownership: ownershipPolicy('sections.known') } as const;

/** The re-authentication an assignment needs (D-040, D-128): the same window as a parent's link. */
const ASSIGN_REAUTH_MS = 5 * 60_000;

export const createSectionRoute = defineRoute({
  method: 'post',
  path: '/api/admin/sections',
  access: {
    roles: ['admin'],
    ownership: { none: 'creates a new section; an ID that was ever used is refused' },
  },
  summary: 'Create a section, without a schedule or a teacher yet',
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: CreateSectionRequestSchema } },
    },
  },
  responses: { 204: { description: 'Created' } },
});

export const updateSectionRoute = defineRoute({
  method: 'put',
  path: '/api/admin/sections/{sectionId}',
  access,
  summary: "Change a section's name, gender or group link",
  request: {
    params: SectionParamsSchema,
    body: {
      required: true,
      content: { 'application/json': { schema: UpdateSectionRequestSchema } },
    },
  },
  responses: { 204: { description: 'Saved' } },
});

export const archiveSectionRoute = defineRoute({
  method: 'post',
  path: '/api/admin/sections/{sectionId}/archive',
  access,
  summary: 'Archive a section, for good',
  request: {
    params: SectionParamsSchema,
    body: {
      required: true,
      content: { 'application/json': { schema: ArchiveSectionRequestSchema } },
    },
  },
  responses: { 204: { description: 'Archived' } },
});

const clashResult = {
  200: {
    description: 'Saved, or the clashes to accept first',
    content: { 'application/json': { schema: ClashResultSchema } },
  },
} as const;

export const setScheduleRoute = defineRoute({
  method: 'put',
  path: '/api/admin/sections/{sectionId}/schedule',
  access,
  summary: "Replace a section's weekly schedule from a day on",
  request: {
    params: SectionParamsSchema,
    body: { required: true, content: { 'application/json': { schema: ScheduleRequestSchema } } },
  },
  responses: {
    200: {
      description: 'Saved, or what to accept first',
      content: { 'application/json': { schema: ScheduleResultSchema } },
    },
  },
});

export const assignTeacherRoute = defineRoute({
  method: 'put',
  path: '/api/admin/sections/{sectionId}/teachers/{teacherId}',
  access: { ...access, reauthWithinMs: ASSIGN_REAUTH_MS },
  summary: 'Assign a teacher to a section, after a recent password',
  request: {
    params: SectionTeacherParamsSchema,
    body: {
      required: true,
      content: { 'application/json': { schema: AssignTeacherRequestSchema } },
    },
  },
  responses: clashResult,
});

export const removeTeacherRoute = defineRoute({
  method: 'delete',
  path: '/api/admin/sections/{sectionId}/teachers/{teacherId}',
  access,
  summary: 'Remove a teacher from a section, which ends their access at once',
  request: { params: SectionTeacherParamsSchema },
  responses: { 204: { description: 'Not assigned, now or already' } },
});

export interface SectionsOptions {
  /** Wired by `app.ts`. Required: a missing one would let a section with students be archived. */
  readonly sectionUse: SectionUse;
  /** Wired by `app.ts` (T2.1). Required: a missing one would put a schedule over an extra session. */
  readonly scheduleEffect: ScheduleEffect;
}

export const createSectionsModule = ({
  sectionUse,
  scheduleEffect,
}: SectionsOptions): ApiModule => ({
  name: 'sections',
  register(app: ApiApp, deps: AppDeps) {
    app.openapi(createSectionRoute, async (c) => {
      await createSection(deps, c.var.scope, requirePrincipal(c), c.req.valid('json'));
      return c.body(null, 204);
    });
    app.openapi(updateSectionRoute, async (c) => {
      const { sectionId } = c.req.valid('param');
      await updateSection(deps, c.var.scope, requirePrincipal(c), sectionId, c.req.valid('json'));
      return c.body(null, 204);
    });
    app.openapi(archiveSectionRoute, async (c) => {
      const { sectionId } = c.req.valid('param');
      const { version } = c.req.valid('json');
      await archiveSection(
        deps,
        sectionUse,
        scheduleEffect,
        c.var.scope,
        requirePrincipal(c),
        sectionId,
        version,
      );
      return c.body(null, 204);
    });
    app.openapi(setScheduleRoute, async (c) => {
      c.header('Cache-Control', 'no-store');
      const { sectionId } = c.req.valid('param');
      const caller = requirePrincipal(c);
      return c.json(
        await setSchedule(
          deps,
          scheduleEffect,
          c.var.scope,
          caller,
          sectionId,
          c.req.valid('json'),
        ),
        200,
      );
    });
    app.openapi(assignTeacherRoute, async (c) => {
      c.header('Cache-Control', 'no-store');
      const { acceptClashes } = c.req.valid('json');
      const target = c.req.valid('param');
      const caller = requirePrincipal(c);
      return c.json(await assignTeacher(deps, c.var.scope, caller, target, acceptClashes), 200);
    });
    app.openapi(removeTeacherRoute, async (c) => {
      await removeTeacher(deps, c.var.scope, requirePrincipal(c), c.req.valid('param'));
      return c.body(null, 204);
    });
  },
});
