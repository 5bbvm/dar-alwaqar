// The access cases of sessions and attendance (D-086, T2.2, T2.3): a teacher in the sections they are assigned to
// and no other, an admin in every section there is.
import type { RouteAccessCases } from '../../testing/access-matrix.ts';

type Section = 'lesson' | 'sent' | 'unowned' | 'erased';
const ROUTE = 'class-sessions/{sectionId}/{heldOn}/{startsMinute}';

const onSession = (
  role: 'teacher' | 'admin',
  method: string,
  [route, path]: readonly [string, string],
  own: Section,
  body?: unknown,
): RouteAccessCases => {
  const request = (section: Section) => ({
    path: `/api/${role}/class-sessions/{${section}}/{today}/0${path}`,
    ...(body === undefined ? {} : { body }),
  });
  return {
    route: `${method} /api/${role}/${ROUTE}${route}`,
    cases: [
      { kind: 'own', role, request: request(own), status: 200 },
      { kind: 'foreign', role, request: request(role === 'teacher' ? 'unowned' : 'erased') },
    ],
  };
};

const forRole = (role: 'teacher' | 'admin'): RouteAccessCases[] => [
  onSession(role, 'GET', ['', ''], 'lesson'),
  onSession(role, 'PUT', ['/attendance', '/attendance'], 'lesson', {
    rosterHash: '{roster}',
    exceptions: [],
  }),
  onSession(role, 'PATCH', ['/attendance/{studentId}', '/attendance/{marked}'], 'sent', {
    status: 'late',
    version: 1,
  }),
];

export const attendanceAccessCases: readonly RouteAccessCases[] = [
  {
    route: 'GET /api/teacher/class-sessions',
    cases: [{ kind: 'allowed', role: 'teacher', status: 200 }],
  },
  ...forRole('teacher'),
  ...forRole('admin'),
  {
    route: 'GET /api/admin/missing-attendance',
    cases: [{ kind: 'allowed', role: 'admin', status: 200 }],
  },
  {
    route: 'GET /api/admin/sections/{sectionId}/past-class-sessions',
    cases: [
      {
        kind: 'own',
        role: 'admin',
        request: { path: '/api/admin/sections/{section}/past-class-sessions' },
        status: 200,
      },
      {
        kind: 'foreign',
        role: 'admin',
        request: { path: '/api/admin/sections/{erased}/past-class-sessions' },
      },
    ],
  },
];
