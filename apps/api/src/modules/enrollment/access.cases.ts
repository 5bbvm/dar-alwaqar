// The access cases of the enrollment routes (D-086, T1.3a): admins only.
import type { RouteAccessCases } from '../../testing/access-matrix.ts';

export const enrollmentAccessCases: readonly RouteAccessCases[] = [
  {
    route: 'POST /api/admin/students',
    cases: [
      {
        kind: 'allowed',
        role: 'admin',
        request: {
          body: { personId: '{fresh}', fullName: 'Synthetic Student', gender: 'female' },
        },
        status: 201,
      },
    ],
  },
];
