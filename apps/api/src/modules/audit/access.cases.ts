// The access cases of the security notices (D-086, T0.5b): admins only, and each admin reads the
// notices and moves their own mark (no person in the request).
import type { RouteAccessCases } from '../../testing/access-matrix.ts';

export const auditAccessCases: readonly RouteAccessCases[] = [
  { route: 'GET /api/admin/notices', cases: [{ kind: 'allowed', role: 'admin', status: 200 }] },
  {
    route: 'POST /api/admin/notices/seen',
    cases: [{ kind: 'allowed', role: 'admin', request: { body: { upToId: 0 } }, status: 200 }],
  },
];
