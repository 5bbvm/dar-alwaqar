// The access cases of the phones (D-086, T3.2): everyone signed in, for the phone they hold.
import { ROLES } from '@dar-alwaqar/shared';
import type { RouteAccessCases } from '../../testing/access-matrix.ts';

const endpoint = 'https://fcm.googleapis.com/fcm/send/synthetic';
/** As the tests' push transport gives it. */
const publicKey = 'synthetic';

export const pushAccessCases: readonly RouteAccessCases[] = [
  {
    route: 'GET /api/push/key',
    cases: ROLES.map((role) => ({ kind: 'allowed', role, status: 200 })),
  },
  {
    route: 'POST /api/push/subscriptions',
    cases: ROLES.map((role) => ({
      kind: 'allowed',
      role,
      request: { body: { endpoint, publicKey } },
      status: 204,
    })),
  },
  {
    route: 'DELETE /api/push/subscriptions',
    cases: ROLES.map((role) => ({
      kind: 'allowed',
      role,
      request: { body: { endpoint } },
      status: 204,
    })),
  },
];
