// The access cases of the evaluation's routes (D-086, T2.4): a teacher in a section they are assigned to, an admin in
// every one; and the next assignment of a student the teacher has now.
import type { RouteAccessCases } from '../../testing/access-matrix.ts';

const forRole = (role: 'teacher' | 'admin'): RouteAccessCases[] => {
  const request = (section: string) => ({
    path: `/api/${role}/class-sessions/{${section}}/{today}/0/evaluations/{marked}`,
  });
  const route = `/api/${role}/class-sessions/{sectionId}/{heldOn}/{startsMinute}/evaluations/{studentId}`;
  const body = { memorization: 1, tajweed: null, behavior: null, note: null, version: null };
  const other = role === 'teacher' ? 'unowned' : 'erased';
  return [
    {
      route: `GET ${route}`,
      cases: [
        { kind: 'own', role, request: request('sent'), status: 200 },
        { kind: 'foreign', role, request: request(other) },
      ],
    },
    {
      route: `PUT ${route}`,
      cases: [
        { kind: 'own', role, request: { ...request('sent'), body }, status: 200 },
        { kind: 'foreign', role, request: { ...request(other), body } },
      ],
    },
  ];
};

const assign = (student: string) => ({
  path: `/api/teacher/students/{${student}}/assignment`,
  body: { assignmentId: '{fresh}', text: 'Synthetic', replaces: null },
});

export const evaluationAccessCases: readonly RouteAccessCases[] = [
  ...forRole('teacher'),
  ...forRole('admin'),
  {
    route: 'PUT /api/teacher/students/{studentId}/assignment',
    cases: [
      { kind: 'own', role: 'teacher', request: assign('marked'), status: 200 },
      // A student of a section the caller does not teach.
      { kind: 'foreign', role: 'teacher', request: assign('enrolled') },
    ],
  },
];
