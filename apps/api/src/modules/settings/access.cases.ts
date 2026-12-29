// The access cases of the center's settings (D-086, T1.1): admins only.
import type { RouteAccessCases } from '../../testing/access-matrix.ts';

export const settingsAccessCases: readonly RouteAccessCases[] = [
  { route: 'GET /api/admin/settings', cases: [{ kind: 'allowed', role: 'admin', status: 200 }] },
  {
    route: 'PUT /api/admin/settings',
    cases: [
      {
        kind: 'allowed',
        role: 'admin',
        request: { body: { contactPhone: null, groupLink: null, version: 0 } },
        status: 200,
      },
    ],
  },
];
