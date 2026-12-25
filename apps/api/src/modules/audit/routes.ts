// The security notices (T0.5b, design §3.8): every admin sees the security-relevant audit entries, and
// moves their own "seen" mark. Neither route takes a person: the mark is the caller's, from the
// session. The read writes nothing; the page holds IDs only, and names are resolved elsewhere.
import { requirePrincipal } from '../../platform/http/auth.ts';
import { defineRoute } from '../../platform/http/define-route.ts';
import type { ApiApp, ApiModule, AppDeps } from '../../platform/http/types.ts';
import { NoticePageSchema, NoticesSeenRequestSchema, NoticesSeenSchema } from './model/actions.ts';
import { createNotices, listNotices, markNoticesSeen } from './service/notices.ts';

export const noticesRoute = defineRoute({
  method: 'get',
  path: '/api/admin/notices',
  access: {
    roles: ['admin'],
    ownership: {
      none: "the center's security notices are shown to every admin; the mark read is the caller's own",
    },
  },
  summary: 'The unseen security notices, oldest first (at most 50)',
  responses: {
    200: {
      description: 'The unseen notices after the caller’s mark',
      content: { 'application/json': { schema: NoticePageSchema } },
    },
  },
});

export const noticesSeenRoute = defineRoute({
  method: 'post',
  path: '/api/admin/notices/seen',
  access: {
    roles: ['admin'],
    ownership: { none: "moves only the caller's own mark, taken from the session" },
  },
  summary: 'Mark the notices seen up to an ID (clamped to what could have been served)',
  request: {
    body: { required: true, content: { 'application/json': { schema: NoticesSeenRequestSchema } } },
  },
  responses: {
    200: {
      description: 'Where the caller’s mark now stands',
      content: { 'application/json': { schema: NoticesSeenSchema } },
    },
  },
});

export function registerAuditRoutes(app: ApiApp, deps: AppDeps): void {
  const notices = createNotices(deps);

  app.openapi(noticesRoute, async (c) => {
    c.header('Cache-Control', 'no-store');
    return c.json(await listNotices(notices, c.var.scope, requirePrincipal(c).personId), 200);
  });

  app.openapi(noticesSeenRoute, async (c) => {
    const { upToId } = c.req.valid('json');
    c.header('Cache-Control', 'no-store');
    return c.json(
      await markNoticesSeen(notices, requirePrincipal(c).personId, upToId, Date.now()),
      200,
    );
  });
}

export const auditModule: ApiModule = { name: 'audit', register: registerAuditRoutes };
