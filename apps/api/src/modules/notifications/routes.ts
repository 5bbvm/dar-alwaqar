// The inbox's routes (T3.1, D-139). Only while acting as a parent: a teacher who is also a parent does not see their
// own child's notices while they act as a teacher. Neither route takes a person: it is the caller, from the session.
import { requirePrincipal } from '../../platform/http/auth.ts';
import { defineRoute } from '../../platform/http/define-route.ts';
import type { ApiModule } from '../../platform/http/types.ts';
import {
  InboxQuerySchema,
  InboxSchema,
  InboxSeenRequestSchema,
  InboxSeenSchema,
  parseCursor,
} from './model.ts';
import { markSeen, readInbox } from './service/inbox.ts';

export const inboxRoute = defineRoute({
  method: 'get',
  path: '/api/inbox',
  access: {
    roles: ['parent'],
    ownership: { none: "reads only the caller's own inbox, taken from the session" },
  },
  summary: "The caller's notices, the newest first",
  request: { query: InboxQuerySchema },
  responses: {
    200: {
      description: 'One page of the inbox',
      content: { 'application/json': { schema: InboxSchema } },
    },
  },
});

export const inboxSeenRoute = defineRoute({
  method: 'post',
  path: '/api/inbox/seen',
  access: {
    roles: ['parent'],
    ownership: { none: "marks only the caller's own notices; any other ID is ignored" },
  },
  summary: 'Mark the notices that were shown',
  request: {
    body: { required: true, content: { 'application/json': { schema: InboxSeenRequestSchema } } },
  },
  responses: {
    200: {
      description: 'Whether anything is still new',
      content: { 'application/json': { schema: InboxSeenSchema } },
    },
  },
});

export const notificationsModule: ApiModule = {
  name: 'notifications',
  register(app, deps) {
    app.openapi(inboxRoute, async (c) => {
      c.header('Cache-Control', 'no-store');
      const before = parseCursor(c.req.valid('query').before);
      return c.json(await readInbox(deps, requirePrincipal(c).personId, before), 200);
    });
    app.openapi(inboxSeenRoute, async (c) => {
      c.header('Cache-Control', 'no-store');
      const { noticeIds } = c.req.valid('json');
      return c.json(await markSeen(deps, requirePrincipal(c).personId, noticeIds), 200);
    });
  },
};
