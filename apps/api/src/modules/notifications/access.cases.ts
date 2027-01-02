// The access cases of the inbox (D-086, T3.1): a parent's own, and refused to every other role.
import type { RouteAccessCases } from '../../testing/access-matrix.ts';

export const notificationsAccessCases: readonly RouteAccessCases[] = [
  { route: 'GET /api/inbox', cases: [{ kind: 'allowed', role: 'parent', status: 200 }] },
  {
    route: 'POST /api/inbox/seen',
    cases: [
      {
        kind: 'allowed',
        role: 'parent',
        request: { body: { noticeIds: ['{missing}'] } },
        status: 200,
      },
    ],
  },
];
