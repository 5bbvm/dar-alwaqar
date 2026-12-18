// The access cases of the backup endpoints (D-086, D-108): admins only. The bucket is empty in the
// matrix, so a permitted download reaches the handler and gets its 404.
import type { RouteAccessCases } from '../../testing/access-matrix.ts';

export const backupAccessCases: readonly RouteAccessCases[] = [
  {
    route: 'GET /api/admin/backups/latest',
    cases: [{ kind: 'allowed', role: 'admin', status: 200 }],
  },
  {
    route: 'POST /api/admin/backups/download',
    cases: [
      {
        kind: 'allowed',
        role: 'admin',
        request: { body: { key: 'exports/v1/2026-01-01T00-00-00Z-00000000.age' } },
        status: 404,
      },
    ],
  },
];
