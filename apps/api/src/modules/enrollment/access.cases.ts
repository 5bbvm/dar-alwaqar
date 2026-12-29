// The access cases of the enrollment routes (D-086, T1.3a, T1.3b): admins only; an erased student is a
// stranger.
import type { RouteAccessCases } from '../../testing/access-matrix.ts';

export const enrollmentAccessCases: readonly RouteAccessCases[] = [
  {
    route: 'POST /api/admin/students',
    cases: [
      {
        kind: 'allowed',
        role: 'admin',
        request: {
          body: {
            personId: '{fresh}',
            fullName: 'Synthetic Student',
            gender: 'female',
            guardianIds: ['{parent}'],
          },
        },
        status: 201,
      },
    ],
  },
  ...(['PUT', 'DELETE'] as const).map(
    (method): RouteAccessCases => ({
      route: `${method} /api/admin/students/{studentId}/guardians/{guardianId}`,
      cases: [
        {
          kind: 'own',
          role: 'admin',
          request: { path: '/api/admin/students/{student}/guardians/{parent}' },
          status: 204,
        },
        {
          kind: 'foreign',
          role: 'admin',
          request: { path: '/api/admin/students/{erased}/guardians/{parent}' },
        },
      ],
    }),
  ),
];
