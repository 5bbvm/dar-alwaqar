// The directory's routes (T1.3a): admins only, reads only, never cached.
import { defineRoute } from '../../platform/http/define-route.ts';
import { ownershipPolicy } from '../../platform/http/ownership.ts';
import type { ApiApp, ApiModule, AppDeps } from '../../platform/http/types.ts';
import {
  AdminHomeSchema,
  ListPeopleRequestSchema,
  PeopleListSchema,
  PersonPageSchema,
  PersonParamsSchema,
  SameNameRequestSchema,
  SameNameSchema,
  SectionListSchema,
  SectionPageSchema,
  SectionParamsSchema,
} from './model.ts';
import { adminHome } from './service/home.ts';
import { listDirectory, personPage, sameName, sectionList, sectionPage } from './service/lists.ts';

const access = {
  roles: ['admin'],
  ownership: { none: 'every admin manages everyone at the centre; the request names no person' },
} as const;

export const homeRoute = defineRoute({
  method: 'get',
  path: '/api/admin/home',
  access,
  summary: "The center's numbers and today's sessions",
  responses: {
    200: {
      description: 'The numbers, and every session of today',
      content: { 'application/json': { schema: AdminHomeSchema } },
    },
  },
});

/** A POST that only reads: a name typed to search must not appear in an address. */
export const listPeopleRoute = defineRoute({
  method: 'post',
  path: '/api/admin/people/search',
  access,
  summary: 'A page of the students, parents, teachers or admins, by name',
  request: {
    body: { required: true, content: { 'application/json': { schema: ListPeopleRequestSchema } } },
  },
  responses: {
    200: {
      description: 'At most 50 people, sorted by name',
      content: { 'application/json': { schema: PeopleListSchema } },
    },
  },
});

export const sameNameRoute = defineRoute({
  method: 'post',
  path: '/api/admin/people/same-name',
  access,
  summary: 'Who already has this name, asked before creating a person',
  request: {
    body: { required: true, content: { 'application/json': { schema: SameNameRequestSchema } } },
  },
  responses: {
    200: {
      description: 'At most five people',
      content: { 'application/json': { schema: SameNameSchema } },
    },
  },
});

export const personRoute = defineRoute({
  method: 'get',
  path: '/api/admin/people/{personId}',
  access: { roles: ['admin'], ownership: ownershipPolicy('people.active') },
  summary: "One person's page",
  request: { params: PersonParamsSchema },
  responses: {
    200: {
      description: 'The person, and their account if they have one',
      content: { 'application/json': { schema: PersonPageSchema } },
    },
  },
});

export const sectionListRoute = defineRoute({
  method: 'get',
  path: '/api/admin/sections',
  access: { roles: ['admin'], ownership: { none: 'every admin manages every section' } },
  summary: 'Every section, with its schedule',
  responses: {
    200: {
      description: 'The sections, by name',
      content: { 'application/json': { schema: SectionListSchema } },
    },
  },
});

export const sectionRoute = defineRoute({
  method: 'get',
  path: '/api/admin/sections/{sectionId}',
  access: { roles: ['admin'], ownership: ownershipPolicy('sections.known') },
  summary: "One section's page",
  request: { params: SectionParamsSchema },
  responses: {
    200: {
      description: 'The section, its schedule and its teachers',
      content: { 'application/json': { schema: SectionPageSchema } },
    },
  },
});

export const directoryModule: ApiModule = {
  name: 'directory',
  register(app: ApiApp, deps: AppDeps) {
    app.openapi(homeRoute, async (c) => {
      c.header('Cache-Control', 'no-store');
      return c.json(await adminHome(deps), 200);
    });
    app.openapi(listPeopleRoute, async (c) => {
      c.header('Cache-Control', 'no-store');
      return c.json(await listDirectory(deps, c.req.valid('json')), 200);
    });
    app.openapi(sameNameRoute, async (c) => {
      c.header('Cache-Control', 'no-store');
      return c.json(await sameName(deps, c.req.valid('json').fullName), 200);
    });
    app.openapi(personRoute, async (c) => {
      c.header('Cache-Control', 'no-store');
      return c.json(await personPage(deps, c.req.valid('param').personId), 200);
    });
    app.openapi(sectionListRoute, async (c) => {
      c.header('Cache-Control', 'no-store');
      return c.json(await sectionList(deps), 200);
    });
    app.openapi(sectionRoute, async (c) => {
      c.header('Cache-Control', 'no-store');
      return c.json(await sectionPage(deps, c.req.valid('param').sectionId), 200);
    });
  },
};
