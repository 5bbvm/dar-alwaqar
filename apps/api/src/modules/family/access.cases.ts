// The access cases of the parents' routes (D-086, T3.3): a parent's own child, and nobody else's.
import type { RouteAccessCases } from '../../testing/access-matrix.ts';

const record = (student: string) => ({ path: `/api/parent/children/{${student}}/history` });

export const familyAccessCases: readonly RouteAccessCases[] = [
  {
    route: 'GET /api/parent/children',
    cases: [{ kind: 'allowed', role: 'parent', status: 200 }],
  },
  {
    route: 'GET /api/parent/children/{studentId}/history',
    cases: [
      { kind: 'own', role: 'parent', request: record('marked'), status: 200 },
      { kind: 'foreign', role: 'parent', request: record('enrolled') },
    ],
  },
];
