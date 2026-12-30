// The access cases of the enrollment routes (D-086, T1.3a, T1.3b, T1.4): admins only; an erased student is a
// stranger.
import type { RouteAccessCases } from '../../testing/access-matrix.ts';

const NEXT = { enrollmentId: '{fresh}', sectionId: '{section}', startsOn: '{today}' };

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
  {
    route: 'POST /api/admin/students/{studentId}/enrollments',
    cases: [
      {
        kind: 'own',
        role: 'admin',
        request: { path: '/api/admin/students/{student}/enrollments', body: NEXT },
        status: 204,
      },
      {
        kind: 'foreign',
        role: 'admin',
        request: { path: '/api/admin/students/{erased}/enrollments', body: NEXT },
      },
    ],
  },
  ...(
    [
      ['transfer', NEXT],
      ['end', { endsOn: '{tomorrow}' }],
    ] as const
  ).map(
    ([action, body]): RouteAccessCases => ({
      route: `POST /api/admin/students/{studentId}/enrollments/{enrollmentId}/${action}`,
      cases: [
        {
          kind: 'own',
          role: 'admin',
          request: {
            path: `/api/admin/students/{enrolled}/enrollments/{enrollment}/${action}`,
            body,
          },
          status: 204,
        },
        {
          kind: 'foreign',
          role: 'admin',
          request: {
            path: `/api/admin/students/{erased}/enrollments/{enrollment}/${action}`,
            body,
          },
        },
      ],
    }),
  ),
];
