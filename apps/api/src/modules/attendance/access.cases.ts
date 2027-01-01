// The access cases of the teacher's sessions (D-086, T2.2): the sections the caller is assigned to, and no other.
import type { RouteAccessCases } from '../../testing/access-matrix.ts';

const SESSION = '/api/teacher/class-sessions/{section}/{today}/0';
const at = (path: string, section: 'lesson' | 'unowned') =>
  path.replace('{section}', `{${section}}`);

const onSession = (route: string, path: string, body?: unknown): RouteAccessCases => {
  const request = (section: 'lesson' | 'unowned') => ({
    path: at(path, section),
    ...(body === undefined ? {} : { body }),
  });
  return {
    route,
    cases: [
      { kind: 'own', role: 'teacher', request: request('lesson'), status: 200 },
      { kind: 'foreign', role: 'teacher', request: request('unowned') },
    ],
  };
};

export const attendanceAccessCases: readonly RouteAccessCases[] = [
  {
    route: 'GET /api/teacher/class-sessions',
    cases: [{ kind: 'allowed', role: 'teacher', status: 200 }],
  },
  onSession('GET /api/teacher/class-sessions/{sectionId}/{heldOn}/{startsMinute}', SESSION),
  onSession(
    'PUT /api/teacher/class-sessions/{sectionId}/{heldOn}/{startsMinute}/attendance',
    `${SESSION}/attendance`,
    { rosterHash: '{roster}', exceptions: [] },
  ),
];
